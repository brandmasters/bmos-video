import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultWorkflows, projectDurations, type Job, type Project, type StepEvent, type Workflow } from '@bmv/shared';
import { TEST_MEDIA, removeTestMedia, useTestMedia } from './helpers';

/**
 * A video that edits itself, and what happens after: the sample clip dropped with the LinkedIn workflow runs every step
 * to Approval; then the request for a yes, the posts, and a version for another channel. No outside service is touched.
 */
useTestMedia();

let app: FastifyInstance, base: string;
let steps: StepEvent[] = [];
let mods: {
  finished: typeof import('../src/jobs/queue').finished;
  ffmpeg: typeof import('../src/media/ffmpeg').ffmpeg;
  ffprobe: typeof import('../src/media/ffmpeg').ffprobe;
  posts: typeof import('../src/publish/posts');
  post: typeof import('../src/engines/post');
  sound: typeof import('../src/export/sound');
};

const file = (relative: string) => path.join(TEST_MEDIA, relative);
const api = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; data: T; headers: Headers }> => {
  const res = await fetch(base + url, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  return { status: res.status, data: await res.json() as T, headers: res.headers };
};
const get = async (id: string): Promise<Project> => (await api<Project>('GET', `/api/projects/${id}`)).data;
async function upload(name: string, from: string, workflowId: string): Promise<{ project: Project; job: Job }> {
  const form = new FormData();
  form.append('workflowId', workflowId);
  form.append('file', await fs.openAsBlob(from), name);
  const res = await fetch(`${base}/api/projects`, { method: 'POST', body: form });
  expect(res.status).toBe(200);
  return await res.json() as { project: Project; job: Job };
}
/** Waits until the video has stopped editing itself. */
async function settled(id: string): Promise<Project> {
  for (let i = 0; i < 6000; i++) {
    const p = await get(id);
    if (p.status !== 'importing' && p.status !== 'editing-itself') return p;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('The video never finished editing itself');
}
const step = (p: Project, key: string) => p.steps.find(s => s.key === key)!;
async function videoOf(relative: string): Promise<{ width: number; height: number; duration: number; audio: number }> {
  const raw = JSON.parse(await mods.ffprobe(['-print_format', 'json', '-show_streams', file(relative)])) as { streams: { codec_type: string; width: number; height: number; duration: string }[] };
  const v = raw.streams.find(s => s.codec_type === 'video')!, a = raw.streams.find(s => s.codec_type === 'audio');
  return { width: v.width, height: v.height, duration: Number(v.duration), audio: Number(a?.duration ?? 0) };
}

beforeAll(async () => {
  const { buildApp } = await import('../src/app');
  const { subscribe } = await import('../src/bus');
  mods = { ...(await import('../src/jobs/queue')), ...(await import('../src/media/ffmpeg')), posts: await import('../src/publish/posts'), post: await import('../src/engines/post'), sound: await import('../src/export/sound') };
  for (const key of ['SLACK_BOT_TOKEN', 'SLACK_CHANNEL', 'SLACK_WEBHOOK_URL', 'POST_UNCONNECTED', 'PUBLIC_URL']) delete process.env[key];
  app = await buildApp();
  base = await app.listen({ host: '127.0.0.1', port: 0 });
  subscribe(e => { if (e.event === 'step') steps.push(e.data as StepEvent); });
});

afterAll(async () => {
  await app.close();
  removeTestMedia();
});

describe('the sample clip, dropped with the LinkedIn workflow', () => {
  let project: Project;
  let token = '';

  it('edits itself step by step and stops at Approval, with a finished file of the right length', async () => {
    const { makeSample, SAMPLE_FILE } = await import('../src/media/sample');
    fs.mkdirSync(file('drop'), { recursive: true });
    await makeSample(file('drop'));
    const started = Date.now();
    const made = await upload('why nobody replies.mp4', path.join(file('drop'), SAMPLE_FILE), 'wf-linkedin');
    expect(made.project).toMatchObject({ workflowId: 'wf-linkedin', status: 'importing' });
    expect(await mods.finished(made.job.id)).toMatchObject({ state: 'done' });
    const imported = Date.now();
    // The import hands straight over: the video is never shown as waiting for a person in between.
    expect((await get(made.project.id)).status).toBe('editing-itself');
    project = await settled(made.project.id);
    console.log(`sample with the LinkedIn workflow: import ${((imported - started) / 1000).toFixed(1)} s, workflow ${((Date.now() - imported) / 1000).toFixed(1)} s; steps: ${project.steps.map(s => `${s.key} ${s.status} "${s.summary}"`).join(' | ')}`);

    expect(project.status).toBe('needs-you');
    expect(step(project, 'cut').status).toMatch(/^(done|review)$/);
    expect(step(project, 'cut').summary).toMatch(/^\d+s removed/);
    expect(step(project, 'voice')).toMatchObject({ status: 'done', summary: 'Cleaned' });
    expect(step(project, 'colour').status).toMatch(/^(done|review)$/);
    expect(step(project, 'colour').summary).toContain('Warm studio');
    expect(step(project, 'graphics')).toMatchObject({ status: 'done', summary: '3 added' });
    expect(step(project, 'captions')).toMatchObject({ status: 'done', summary: 'Clean line' });
    // Music by style needs a music service, and none is connected: the sound effects are added, and the step says what it did.
    expect(step(project, 'music')).toMatchObject({ status: 'done', summary: '2 sound effects' });
    expect(step(project, 'export')).toMatchObject({ status: 'done', summary: '1080p ready' });
    expect(step(project, 'approval')).toMatchObject({ status: 'needs-you', summary: 'Needs you' });
    expect(step(project, 'schedule')).toMatchObject({ status: 'waiting', summary: 'LinkedIn' });
    // Repurpose has no channel in this workflow, so it is off.
    expect(step(project, 'repurpose').status).toBe('off');

    // Every edit is the workflow's, made with the shared rules.
    expect(project.cuts.length).toBeGreaterThan(3);
    expect(project.cuts.every(c => c.by === 'workflow')).toBe(true);
    expect(new Set(project.cuts.map(c => c.reason))).toEqual(new Set(['filler', 'silence', 'retake']));
    expect(project.voice.clean).toBe(true);
    expect(project.look).toMatchObject({ correct: true, lookId: 'warm-studio' });
    expect(project.look.correction).toBeDefined();
    expect(project.graphics.map(g => g.kind).sort()).toEqual(['intro', 'logo', 'title']);
    expect(project.captions).toMatchObject({ on: true, style: 'clean-line', language: 'en' });
    expect(project.captions.lines.length).toBeGreaterThan(3);
    expect(project.audio.map(a => a.sfx).sort()).toEqual(['soft-pop', 'whoosh']);
    expect(project.export).toMatchObject({ aspect: '16:9', height: 1080 });
    expect(project.approval).toMatchObject({ state: 'not-sent', via: 'slack' });
    expect(project.schedule).toMatchObject({ channel: 'LinkedIn', channels: ['LinkedIn'], when: 'approved', state: 'none' });

    // The finished file: the shape and size the workflow asks for, as long as the cut says, at streaming loudness.
    const made169 = project.export.files!['16:9']!;
    expect(made169.file).toBe(project.export.file);
    const v = await videoOf(made169.file);
    const want = projectDurations(project).out;
    expect(v).toMatchObject({ width: 1920, height: 1080 });
    expect(Math.abs(v.duration - want)).toBeLessThan(0.15);
    expect(Math.abs(v.duration - v.audio)).toBeLessThan(0.05);
    expect(want).toBeLessThan(project.media!.duration - 5);
    const loud = mods.sound.readLoudness(await mods.ffmpeg(['-i', file(made169.file), '-vn', '-af', mods.sound.METER, '-f', 'null', '-'], { logs: true }))!;
    console.log(`sample, finished file: ${v.duration.toFixed(2)} s (cut says ${want.toFixed(2)} s), ${loud.integrated} LUFS, true peak ${loud.truePeak} dBTP`);
    expect(loud.integrated).toBeGreaterThan(-17); expect(loud.integrated).toBeLessThan(-15);
    expect(loud.truePeak).toBeLessThan(-1.5);
  });

  it('told the screens about each step as it started and as it ended, in order', () => {
    const mine = steps.filter(e => e.projectId === project.id);
    expect(mine.map(e => `${e.key}:${e.status}`)).toEqual([
      'cut:working', `cut:${step(project, 'cut').status}`, 'voice:working', 'voice:done', 'colour:working', `colour:${step(project, 'colour').status}`,
      'graphics:working', 'graphics:done', 'captions:working', 'captions:done', 'music:working', 'music:done', 'export:working', 'export:done',
      'approval:needs-you', 'schedule:waiting',
    ]);
    // The event and the stored step say the same few words.
    for (const e of mine.filter(x => x.status !== 'working')) expect(step(project, e.key).summary).toBe(e.summary);
    expect(mine.filter(x => x.status === 'working').every(x => x.summary === '')).toBe(true);
  });

  it('lists it on Home with its workflow, and counts it against the workflow', async () => {
    const row = (await api<{ id: string; workflowId?: string; postAt: string | null; status: string }[]>('GET', '/api/projects')).data.find(r => r.id === project.id)!;
    expect(row).toMatchObject({ workflowId: 'wf-linkedin', postAt: null, status: 'needs-you' });
    const library = (await api<{ workflows: Workflow[] }>('GET', '/api/library')).data;
    expect(library.workflows.find(w => w.id === 'wf-linkedin')!.usedOn).toBe(1);
  });

  it('sends it for a yes with a token of its own, and says plainly that Slack did not get it', async () => {
    const sent = await api<Project>('POST', `/api/projects/${project.id}/approval/send`, { approver: 'Emma Clarke', via: 'slack' });
    expect(sent.status).toBe(200);
    expect(sent.data.approval).toMatchObject({ approver: 'Emma Clarke', via: 'slack', state: 'sent' });
    expect(sent.data.status).toBe('needs-you');
    expect(step(sent.data, 'approval')).toMatchObject({ status: 'working', summary: 'Sent' });
    token = sent.data.approval.token!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // Nothing is connected: nothing left this computer, the answer says so, and the link is there to copy.
    expect(sent.data.approval.delivery).toEqual({
      sent: false, via: 'slack', note: 'Slack is not connected, so the request was not sent there. Copy the link and pass it on.',
      link: expect.stringMatching(new RegExp(`/#/approve/${project.id}/${token}$`)),
    });
    // It is on the stored document too, so a reload says the same.
    expect((await get(project.id)).approval.delivery).toEqual(sent.data.approval.delivery);
    const places = (await api<{ connections: { id: string; connected: boolean }[] }>('GET', '/api/connections')).data.connections;
    expect(places).toEqual(['LinkedIn', 'Instagram', 'YouTube', 'slack', 'email'].map(id => ({ id, connected: false })));
    project = sent.data;
  });

  it('shows the approver the video and what was done, and nothing else; a wrong key opens nothing', async () => {
    const view = await api<Record<string, unknown>>('GET', `/api/approvals/${project.id}/${token}`);
    expect(view.status).toBe(200);
    expect(Object.keys(view.data).sort()).toEqual(['approver', 'aspect', 'done', 'duration', 'notes', 'poster', 'posts', 'projectId', 'state', 'title', 'video']);
    expect(view.data).toMatchObject({ projectId: project.id, title: 'why nobody replies', approver: 'Emma Clarke', state: 'sent', aspect: '16:9', video: project.export.files!['16:9']!.file, notes: [] });
    expect(view.data.posts).toEqual([{ channel: 'LinkedIn', state: 'waiting', at: null, connected: false }]);
    expect((view.data.done as { key: string; text: string; by: string }[]).map(d => d.key)).toEqual(['cut', 'voice', 'colour', 'graphics', 'captions', 'music', 'export']);
    expect((view.data.done as { key: string; text: string; by: string }[]).find(d => d.key === 'export')).toMatchObject({ text: expect.stringContaining('Wide 16:9, 1080p'), by: 'workflow' });
    expect(JSON.stringify(view.data)).not.toContain(token);
    for (const url of [`/api/approvals/${project.id}/${token}x`, `/api/approvals/${project.id}/nope`, `/api/approvals/p_nothing/${token}`]) {
      const wrong = await api<{ error: string }>('GET', url);
      expect(wrong.status).toBe(404);
      expect(wrong.data).toEqual({ error: 'This request is not open any more.' });
    }
    expect((await api('POST', `/api/approvals/${project.id}/wrong/approve`)).status).toBe(404);
  });

  it('takes notes pinned to moments, once; a save from the editor cannot undo them; a new send closes the old link', async () => {
    expect((await api('POST', `/api/approvals/${project.id}/${token}/changes`, { notes: [{ text: '   ' }] })).status).toBe(400);
    const asked = await api<{ state: string; notes: { id: string; text: string; tOut?: number }[] }>('POST', `/api/approvals/${project.id}/${token}/changes`, { notes: [{ text: ' make the title bigger ', tOut: 3.2 }, { text: 'lovely otherwise' }] });
    expect(asked.data.state).toBe('changes-asked');
    expect(asked.data.notes).toEqual([{ id: expect.stringMatching(/^note_/), text: 'make the title bigger', tOut: 3.2 }, { id: expect.stringMatching(/^note_/), text: 'lovely otherwise' }]);
    let now = await get(project.id);
    expect(now.status).toBe('needs-you');
    expect(step(now, 'approval')).toMatchObject({ status: 'needs-you', summary: 'Changes asked' });
    // Already answered: a second answer, of either kind, changes nothing.
    expect((await api<{ state: string }>('POST', `/api/approvals/${project.id}/${token}/approve`)).data.state).toBe('changes-asked');
    expect((await get(project.id)).updatedAt).toBe(now.updatedAt);

    // The editor saves its own copy, in which it pretends the video was approved and posted. The server's parts stay the server's.
    const forged: Project = { ...now, title: 'Why nobody replies', approval: { ...now.approval, approver: 'Emma C', state: 'approved', token: 'guess', notes: [] }, schedule: { ...now.schedule, state: 'posted', posts: [{ channel: 'LinkedIn', state: 'posted' }] }, status: 'posted', updatedAt: new Date().toISOString() };
    expect((await api('PUT', `/api/projects/${project.id}`, forged)).status).toBe(200);
    now = await get(project.id);
    expect(now.title).toBe('Why nobody replies');
    expect(now.approval).toMatchObject({ approver: 'Emma C', state: 'changes-asked', token });
    expect(now.approval.notes).toHaveLength(2);
    expect(now.schedule.state).toBe('none'); expect(now.schedule.posts).toBeUndefined(); expect(now.status).toBe('needs-you');

    const again = await api<Project>('POST', `/api/projects/${project.id}/approval/send`, { approver: 'Emma Clarke', via: 'editor' });
    expect(again.data.approval.delivery).toEqual({ sent: false, via: 'editor', link: expect.stringContaining(`/#/approve/${project.id}/`) });
    expect(again.data.approval.token).not.toBe(token);
    expect(again.data.approval.notes).toBeUndefined();
    expect((await api('GET', `/api/approvals/${project.id}/${token}`)).status).toBe(404);
    token = again.data.approval.token!;
    project = again.data;
  });

  it('plans the post on a yes, and leaves it waiting while the channel is not connected', async () => {
    const before = Date.now();
    const yes = await api<{ state: string; posts: { channel: string; state: string; at: string; connected: boolean }[] }>('POST', `/api/approvals/${project.id}/${token}/approve`);
    expect(yes.data.state).toBe('approved');
    expect(yes.data.posts).toEqual([{ channel: 'LinkedIn', state: 'scheduled', at: expect.any(String), connected: false }]);
    project = await get(project.id);
    expect(project.status).toBe('scheduled');
    expect(project.approval).toMatchObject({ state: 'approved', token });
    expect(step(project, 'approval')).toMatchObject({ status: 'done', summary: 'Approved' });
    expect(step(project, 'schedule')).toMatchObject({ status: 'done', summary: 'Scheduled' });
    expect(project.schedule.state).toBe('scheduled');
    expect(Math.abs(new Date(project.schedule.at!).getTime() - before)).toBeLessThan(5000);
    // Approving twice is fine and changes nothing.
    await api('POST', `/api/approvals/${project.id}/${token}/approve`);
    expect((await get(project.id)).updatedAt).toBe(project.updatedAt);
    const row = (await api<{ id: string; postAt: string | null }[]>('GET', '/api/projects')).data.find(r => r.id === project.id)!;
    expect(row.postAt).toBe(project.schedule.at);

    // Its time has come, and nothing is connected: it waits. Nothing is ever marked posted that did not go out.
    expect(await mods.posts.tick(new Date(Date.now() + 60_000))).toBe(1);
    project = await get(project.id);
    expect(project.schedule.posts).toEqual([{ channel: 'LinkedIn', state: 'scheduled', at: project.schedule.at }]);
    expect(project.status).toBe('scheduled');
  });

  it('with POST_UNCONNECTED=fail, marks that post as failed in plain words instead; "Try again" puts it back', async () => {
    process.env.POST_UNCONNECTED = 'fail';
    await mods.posts.tick(new Date(Date.now() + 60_000));
    delete process.env.POST_UNCONNECTED;
    project = await get(project.id);
    expect(project.schedule.posts).toEqual([{ channel: 'LinkedIn', state: 'failed', at: project.schedule.at, error: 'This channel is not connected yet.', fix: 'connect' }]);
    expect(project.schedule.state).toBe('failed'); expect(project.status).toBe('needs-you');
    expect(step(project, 'schedule')).toMatchObject({ status: 'failed', summary: 'Did not post' });
    expect((await api('POST', `/api/projects/${project.id}/schedule/retry`, { channel: 'TikTok' })).status).toBe(400);
    const back = await api<Project>('POST', `/api/projects/${project.id}/schedule/retry`, { channel: 'LinkedIn' });
    expect(back.data.schedule.posts).toEqual([{ channel: 'LinkedIn', state: 'scheduled', at: project.schedule.at }]);
    expect(back.data.status).toBe('scheduled');
    project = back.data;
  });

  it('posts through a connector when one exists, says why when a channel refuses, and plans again when the channels change', async () => {
    // A second and third channel, added in the editor after the yes: their posts are planned at once.
    const edited: Project = { ...project, schedule: { ...project.schedule, channels: ['LinkedIn', 'YouTube', 'Instagram'], title: 'Why nobody replies to your posts' }, updatedAt: new Date().toISOString() };
    expect((await api('PUT', `/api/projects/${project.id}`, edited)).status).toBe(200);
    project = await get(project.id);
    expect(project.schedule.posts!.map(p => `${p.channel}:${p.state}`)).toEqual(['LinkedIn:scheduled', 'YouTube:scheduled', 'Instagram:scheduled']);

    const sent: { channel: string; title: string; file: string }[] = [];
    const undo = [
      mods.post.registerConnector({ id: 'LinkedIn', connected: () => true, account: () => 'Emma Clarke', post: async r => { sent.push({ channel: r.channel, title: r.title, file: r.mediaPath }); return { url: 'https://example.test/post/1' }; } }),
      mods.post.registerConnector({ id: 'YouTube', connected: () => true, post: async () => { throw new mods.post.PostError('YouTube did not take the video: it is longer than this channel allows.', 'export'); } }),
    ];
    expect((await api<{ connections: unknown[] }>('GET', '/api/connections')).data.connections.slice(0, 3)).toEqual([{ id: 'LinkedIn', connected: true, account: 'Emma Clarke' }, { id: 'Instagram', connected: false }, { id: 'YouTube', connected: true }]);
    await mods.posts.tick(new Date(Date.now() + 60_000));
    project = await get(project.id);
    const [linkedIn, youTube, instagram] = project.schedule.posts!;
    expect(linkedIn).toMatchObject({ channel: 'LinkedIn', state: 'posted', url: 'https://example.test/post/1' });
    expect(Date.now() - new Date(linkedIn!.at!).getTime()).toBeLessThan(5000);
    expect(sent).toEqual([{ channel: 'LinkedIn', title: 'Why nobody replies to your posts', file: project.export.files!['16:9']!.file }]);
    expect(youTube).toEqual({ channel: 'YouTube', state: 'failed', at: project.schedule.at, error: 'YouTube did not take the video: it is longer than this channel allows.', fix: 'export' });
    expect(instagram).toMatchObject({ channel: 'Instagram', state: 'scheduled' });
    // One failed post is what the person needs to see.
    expect(project.schedule.state).toBe('failed'); expect(project.status).toBe('needs-you');

    // YouTube is put right and tried again (it goes at once: its time has passed); Instagram was posted by hand.
    undo[1]!();
    mods.post.registerConnector({ id: 'YouTube', connected: () => true, post: async () => ({}) });
    const retried = await api<Project>('POST', `/api/projects/${project.id}/schedule/retry`, { channel: 'YouTube' });
    expect(retried.data.schedule.posts![1]).toMatchObject({ channel: 'YouTube', state: 'posted' });
    expect(retried.data.status).toBe('scheduled');
    const byHand = await api<Project>('POST', `/api/projects/${project.id}/schedule/posted`, { channel: 'Instagram' });
    expect(byHand.data.schedule.posts!.every(p => p.state === 'posted')).toBe(true);
    expect(byHand.data.schedule.state).toBe('posted'); expect(byHand.data.status).toBe('posted');
    expect(step(byHand.data, 'schedule')).toMatchObject({ status: 'done', summary: 'Posted' });
    // What went out cannot be taken back.
    expect((await api('POST', `/api/projects/${project.id}/approval/cancel`)).status).toBe(409);
    project = byHand.data;
    undo[0]!();
  });

  it('makes a version for another channel from the same recording, edited by its own workflow', async () => {
    expect((await api('POST', `/api/projects/${project.id}/repurpose`, { workflowId: 'wf-gone', channel: 'Reels 9:16' })).status).toBe(400);
    const started = Date.now();
    const made = await api<{ project: Project }>('POST', `/api/projects/${project.id}/repurpose`, { workflowId: 'wf-reels', channel: 'Reels 9:16' });
    expect(made.status).toBe(200);
    expect(made.data.project).toMatchObject({ parentId: project.id, channel: 'Reels 9:16', workflowId: 'wf-reels', status: 'editing-itself', title: project.title });
    expect(made.data.project.media).toEqual(project.media);
    expect(made.data.project.transcript).toEqual(project.transcript);
    expect(made.data.project.cuts).toEqual([]);
    const version = await settled(made.data.project.id);
    console.log(`version for Reels: ${((Date.now() - started) / 1000).toFixed(1)} s; steps: ${version.steps.map(s => `${s.key} ${s.status} "${s.summary}"`).join(' | ')}`);
    expect(version.status).toBe('needs-you');
    expect(step(version, 'export')).toMatchObject({ status: 'done', summary: '1080p ready' });
    expect(version.captions.style).toBe('bold-pop');
    const tall = await videoOf(version.export.files!['9:16']!.file);
    expect(tall).toMatchObject({ width: 1080, height: 1920 });
    expect(Math.abs(tall.duration - projectDurations(version).out)).toBeLessThan(0.15);
    // Nothing was copied: the version's folder holds its document and its own finished file only.
    expect(fs.readdirSync(file(`projects/${version.id}`)).sort()).toEqual(['export-1.mp4', 'project.json']);
    const original = await get(project.id);
    expect(step(original, 'repurpose')).toMatchObject({ status: 'done', summary: '1 version' });
    // The original's own posts and yes are untouched.
    expect(original.status).toBe('posted');
    const rows = (await api<{ id: string; parentId?: string; channel?: string; thumb: string }[]>('GET', '/api/projects')).data;
    expect(rows.find(r => r.id === version.id)).toMatchObject({ parentId: project.id, channel: 'Reels 9:16', thumb: `projects/${project.id}/poster.jpg` });

    // Deleting the original keeps the recording while the version still plays it.
    expect((await api('DELETE', `/api/projects/${project.id}`)).status).toBe(200);
    expect((await api('GET', `/api/projects/${project.id}`)).status).toBe(404);
    expect(fs.readdirSync(file(`projects/${project.id}`)).sort()).toEqual(['poster.jpg', 'proxy.mp4', 'source.mp4', 'thumbs.jpg', 'waveform.json']);
    expect((await fetch(`${base}/media/${version.media!.proxy}`, { headers: { range: 'bytes=0-9' } })).status).toBe(206);
    const again = await api<{ job: Job }>('POST', `/api/projects/${version.id}/export`, { aspect: '1:1', height: 720 });
    expect(await mods.finished(again.data.job.id)).toMatchObject({ state: 'done' });
    expect(await videoOf((await get(version.id)).export.files!['1:1']!.file)).toMatchObject({ width: 720, height: 720 });
    // The last version goes: now the recording goes too.
    expect((await api('DELETE', `/api/projects/${version.id}`)).status).toBe(200);
    expect(fs.existsSync(file(`projects/${version.id}`))).toBe(false);
    expect(fs.existsSync(file(`projects/${project.id}`))).toBe(false);
  });
});

describe('a workflow with steps switched off, and a step that cannot be done', () => {
  it('skips what is off, marks what it is unsure of, stops at the step that fails, and leaves the video openable', async () => {
    const library = (await api<{ workflows: Workflow[]; looks: unknown[] }>('GET', '/api/library')).data;
    const broken: Workflow = {
      ...defaultWorkflows()[0]!, id: 'wf-broken', name: 'Broken look',
      steps: defaultWorkflows()[0]!.steps.map(s => (s.key === 'voice' ? { ...s, on: false } : s.key === 'colour' ? { ...s, choice: { correct: true, look: 'look-that-was-deleted' } } : s)),
    };
    expect((await api('PUT', '/api/library', { ...library, workflows: [...library.workflows, broken] })).status).toBe(200);

    // A clip with nobody speaking in it.
    const clip = file('silent.mp4');
    await mods.ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '6', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
    const before = steps.length;
    const made = await upload('silent.mp4', clip, 'wf-broken');
    expect(await mods.finished(made.job.id)).toMatchObject({ state: 'done' });
    const p = await settled(made.project.id);

    expect(p.status).toBe('needs-you');
    expect(step(p, 'cut')).toMatchObject({ status: 'review', summary: 'No speech found, nothing cut' });
    expect(step(p, 'voice')).toMatchObject({ status: 'off', summary: '' });
    expect(step(p, 'colour')).toMatchObject({ status: 'failed', summary: 'The look this workflow used is no longer saved. Pick another look.' });
    // The run stopped there: nothing after it was touched, nothing before it was undone.
    for (const key of ['graphics', 'captions', 'music', 'export', 'approval', 'schedule']) expect(step(p, key)).toMatchObject({ status: 'waiting', summary: '' });
    expect(p.voice.clean).toBe(false);
    expect(p.look.lookId).toBe('none');
    expect(p.graphics).toEqual([]);
    expect(p.export.file).toBeUndefined();
    expect(steps.slice(before).map(e => `${e.key}:${e.status}`)).toEqual(['cut:working', 'cut:review', 'colour:working', 'colour:failed']);
    // It opens, plays, and can be sent nowhere until it has a finished file.
    expect((await fetch(`${base}/media/${p.media!.proxy}`, { headers: { range: 'bytes=0-9' } })).status).toBe(206);
    expect(await api('POST', `/api/projects/${p.id}/approval/send`, { approver: 'Emma', via: 'editor' })).toMatchObject({ status: 400, data: { error: 'There is no finished video to send yet. Export it first.' } });
  });

  it('a video added with a workflow that is no longer saved simply waits for a person', async () => {
    const clip = file('silent.mp4');
    const made = await upload('silent again.mp4', clip, 'wf-never-was');
    expect(await mods.finished(made.job.id)).toMatchObject({ state: 'done' });
    const p = await get(made.project.id);
    expect(p.status).toBe('needs-you');
    expect(step(p, 'cut').status).toBe('review');
  });
});

describe('the rules for "worth a look"', () => {
  it('are simple and say why', async () => {
    const { cutDoubt, correctionAtLimit, REVIEW } = await import('../src/workflow/run');
    const { emptyProject, cutRange } = await import('@bmv/shared');
    const words = Array.from({ length: 60 }, (_, i) => ({ id: `w${i}`, text: 'word', start: i * 0.5, end: i * 0.5 + 0.4, kind: 'word' as const, para: 0 }));
    const base: Project = { ...emptyProject('p_x', 'x'), media: { duration: 30 } as Project['media'], transcript: { engine: 't', language: 'en', words, silences: [] } };
    const all = { fillers: true, silences: true, retakes: true };
    expect(cutDoubt(base, cutRange(base, 0, 6), all)).toBeNull();
    expect(cutDoubt(base, cutRange(base, 0, 30 * REVIEW.cutShare + 0.5), all)).toBe('over 40% of the video');
    const take = (id: string, score: number) => ({ id, start: 0, end: 1, wordIds: [], score, note: '' });
    const close = { ...base, takeGroups: [{ id: 'g', keptTakeId: 'a', takes: [take('a', 0.82), take('b', 0.78)] }] };
    const clear = { ...base, takeGroups: [{ id: 'g', keptTakeId: 'a', takes: [take('a', 0.9), take('b', 0.5)] }] };
    expect(cutDoubt(close, close, all)).toBe('two takes were close');
    expect(cutDoubt(close, close, { ...all, retakes: false })).toBeNull();
    expect(cutDoubt(clear, clear, all)).toBeNull();
    const unsure = { ...base, transcript: { ...base.transcript!, words: words.map(w => ({ ...w, confidence: 0.4 })) } };
    expect(cutDoubt(unsure, unsure, all)).toBe('the speech was hard to hear');
    const few = { ...base, transcript: { ...base.transcript!, words: words.slice(0, 6) } };
    expect(cutDoubt(few, few, all)).toBe('very few words found');

    const fine = { black: 0.02, white: 0.95, gamma: 1.05, rGain: 1.01, gGain: 1, bGain: 0.99 };
    expect(correctionAtLimit(fine)).toBe(false);
    expect(correctionAtLimit({ ...fine, black: 0.08 })).toBe(true);
    expect(correctionAtLimit({ ...fine, gamma: 1.2 })).toBe(true);
    expect(correctionAtLimit({ ...fine, bGain: 0.92 })).toBe(true);
    // No correction at all sits on no limit.
    expect(correctionAtLimit({ black: 0, white: 1, gamma: 1, rGain: 1, gGain: 1, bGain: 1 })).toBe(false);
  });
});
