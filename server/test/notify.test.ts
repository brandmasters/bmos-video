import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApprovalRequest } from '../src/engines/notify';
import { APPROVE_ACTION, approvalPayload, slackNotifier, slackSettings } from '../src/engines/notify/slack';
import { useTestMedia } from './helpers';

/** The Slack message and how it is sent. Nothing here leaves this computer: Slack is a small server made for the test. */
useTestMedia();

const request: ApprovalRequest = {
  message: { channel: '#video-approvals', from: 'Brandmasters Video', text: 'Emma, a video is ready for your yes.', title: 'why nobody replies <now> & then', detail: '0:30 · posts to LinkedIn, Tuesday 9:00', actions: ['Approve', 'Ask for changes'] },
  link: 'https://video.example.com/#/approve/p_1/tok_abc', done: ['21 seconds removed: 3 fillers, 2 silences', 'Corrected, then Warm studio'],
  projectId: 'p_1', token: 'tok_abc',
};

interface Got { url: string; headers: http.IncomingHttpHeaders; body: string }
let slack: http.Server, base: string, got: Got[] = [], answer: { status: number; body: string } = { status: 200, body: '{"ok":true}' };

beforeAll(async () => {
  slack = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { got.push({ url: req.url ?? '', headers: req.headers, body }); res.writeHead(answer.status, { 'content-type': 'application/json' }).end(answer.body); });
  });
  await new Promise<void>(r => slack.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(slack.address() as AddressInfo).port}`;
});
afterAll(() => new Promise(r => slack.close(r)));

describe('the Slack approval message', () => {
  it('says who it is for, what the video is, what was done, where and when it posts, and links to the approval page', () => {
    const p = approvalPayload(request, { channel: '#video-approvals' });
    expect(p.channel).toBe('#video-approvals');
    expect(p.text).toContain('Emma, a video is ready for your yes.');
    expect(p.text).toContain(request.link);
    const text = JSON.stringify(p.blocks);
    expect(text).toContain('0:30 · posts to LinkedIn, Tuesday 9:00');
    expect(text).toContain('21 seconds removed: 3 fillers, 2 silences');
    // Marks Slack reads as its own are written out, so a title cannot break the message or make a link.
    expect(text).toContain('why nobody replies &lt;now&gt; &amp; then');
    const actions = p.blocks.find(b => b.type === 'actions') as { elements: { text: { text: string }; url?: string; value?: string; action_id: string }[] };
    expect(actions.elements.map(e => e.text.text)).toEqual(['Watch the video', 'Approve', 'Ask for changes']);
    // With no way for Slack to call back, every button is a link to the page.
    for (const e of actions.elements) expect(e.url).toBe(request.link);
    expect(p.blocks.length).toBeLessThanOrEqual(50);
  });

  it('lets Approve act inside Slack only when Slack can call back, and adds the picture only when there is one to load', () => {
    const p = approvalPayload({ ...request, poster: 'https://video.example.com/media/projects/p_1/poster.jpg' }, { interactive: true });
    const actions = p.blocks.find(b => b.type === 'actions') as { elements: { url?: string; value?: string; action_id: string }[] };
    const approve = actions.elements.find(e => e.action_id === APPROVE_ACTION)!;
    expect(approve.url).toBeUndefined();
    expect(approve.value).toBe('p_1:tok_abc');
    // Asking for changes needs words, so it always opens the page.
    expect(actions.elements[2]!.url).toBe(request.link);
    expect(JSON.stringify(p.blocks)).toContain('"image_url":"https://video.example.com/media/projects/p_1/poster.jpg"');
    expect(JSON.stringify(approvalPayload(request).blocks)).not.toContain('image_url');
    expect(p.channel).toBeUndefined();
  });
});

describe('sending it', () => {
  it('posts through a bot token to the channel', async () => {
    got = []; answer = { status: 200, body: '{"ok":true}' };
    const notifier = slackNotifier(slackSettings({ SLACK_BOT_TOKEN: 'xoxb-test', SLACK_CHANNEL: 'C123', SLACK_API_URL: `${base}/api` }));
    expect(notifier.connected()).toBe(true);
    expect(await notifier.sendApproval(request)).toEqual({ sent: true, via: 'slack' });
    expect(got).toHaveLength(1);
    expect(got[0]!.url).toBe('/api/chat.postMessage');
    expect(got[0]!.headers.authorization).toBe('Bearer xoxb-test');
    const sent = JSON.parse(got[0]!.body) as { channel: string; blocks: unknown[] };
    expect(sent.channel).toBe('C123');
    expect(sent).toEqual(approvalPayload(request, { channel: 'C123' }));
  });

  it('posts through an incoming webhook', async () => {
    got = []; answer = { status: 200, body: 'ok' };
    const notifier = slackNotifier(slackSettings({ SLACK_WEBHOOK_URL: `${base}/services/T0/B0/xyz` }));
    expect(await notifier.sendApproval(request)).toEqual({ sent: true, via: 'slack' });
    expect(got[0]!.url).toBe('/services/T0/B0/xyz');
    expect(JSON.parse(got[0]!.body)).toEqual(approvalPayload(request));
  });

  it('says plainly when Slack refuses, cannot be reached, or is not connected, and never claims it was sent', async () => {
    got = []; answer = { status: 200, body: '{"ok":false,"error":"channel_not_found"}' };
    const refused = await slackNotifier(slackSettings({ SLACK_BOT_TOKEN: 'xoxb-test', SLACK_CHANNEL: 'C404', SLACK_API_URL: `${base}/api` })).sendApproval(request);
    expect(refused).toMatchObject({ sent: false, reason: expect.stringContaining('was not sent') });
    const unreachable = await slackNotifier(slackSettings({ SLACK_WEBHOOK_URL: 'http://127.0.0.1:1/nothing' })).sendApproval(request);
    expect(unreachable).toMatchObject({ sent: false, reason: expect.stringContaining('could not be reached') });

    for (const key of ['SLACK_BOT_TOKEN', 'SLACK_CHANNEL', 'SLACK_WEBHOOK_URL']) delete process.env[key];
    const { notifierFor, notifyConnections } = await import('../src/engines/notify');
    expect(notifyConnections()).toEqual({ slack: false, email: false });
    const none = notifierFor('slack');
    expect(none.id).toBe('none');
    expect(await none.sendApproval(request)).toEqual({ sent: false, via: 'none', reason: 'Slack is not connected, so the request was not sent there. Copy the link and pass it on.' });
    // A token alone is not enough: it needs its channel.
    expect(slackNotifier(slackSettings({ SLACK_BOT_TOKEN: 'xoxb-test' })).connected()).toBe(false);
  });

  it('knows a real Slack call from a made-up one', async () => {
    const { slackSigned } = await import('../src/routes/publish');
    const raw = 'payload=%7B%7D', now = 1_800_000_000, stamp = String(now);
    const good = `v0=${createHmac('sha256', 'shh').update(`v0:${stamp}:${raw}`).digest('hex')}`;
    expect(slackSigned('shh', stamp, raw, good, now)).toBe(true);
    expect(slackSigned('shh', stamp, raw + 'x', good, now)).toBe(false);
    expect(slackSigned('other', stamp, raw, good, now)).toBe(false);
    expect(slackSigned('shh', stamp, raw, good, now + 3600)).toBe(false);
    expect(slackSigned('', stamp, raw, good, now)).toBe(false);
  });
});
