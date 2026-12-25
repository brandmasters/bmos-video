import type { ApprovalRequest, Delivery, Notifier } from './types';

/**
 * Slack, one of two ways, from `.env`:
 *   SLACK_BOT_TOKEN + SLACK_CHANNEL   a Slack app's bot token (xoxb-…) and the channel it posts to (`chat.postMessage`)
 *   SLACK_WEBHOOK_URL                 an incoming webhook, which already knows its channel
 * SLACK_SIGNING_SECRET, when set, means Slack can reach `POST /api/slack/actions`: the Approve button then approves
 * straight from Slack. Without it both buttons are links to the approval page.
 */
export interface SlackSettings { token?: string; channel?: string; webhook?: string; interactive: boolean; api: string }

export function slackSettings(env: NodeJS.ProcessEnv = process.env): SlackSettings {
  const clean = (v: string | undefined) => v?.trim() || undefined;
  return {
    token: clean(env.SLACK_BOT_TOKEN), channel: clean(env.SLACK_CHANNEL), webhook: clean(env.SLACK_WEBHOOK_URL),
    interactive: !!clean(env.SLACK_SIGNING_SECRET), api: (clean(env.SLACK_API_URL) ?? 'https://slack.com/api').replace(/\/+$/, ''),
  };
}

export const slackReady = (s: SlackSettings): boolean => !!(s.webhook || (s.token && s.channel));

/** Slack's own marks (&, <, >) written so they show as typed. */
const plainText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type Block = Record<string, unknown>;
export interface SlackPayload { channel?: string; text: string; blocks: Block[] }

export const APPROVE_ACTION = 'bmv_approve', CHANGES_ACTION = 'bmv_changes';

/**
 * The approval message as Slack blocks: who it is for, the video's title, its length and where and when it posts,
 * what was done, a button that opens the approval page, and Approve / Ask for changes.
 * Asking for changes always opens the page (the notes are written there); Approve works inside Slack when `interactive`.
 */
export function approvalPayload(request: ApprovalRequest, opts: { channel?: string; interactive?: boolean } = {}): SlackPayload {
  const { message, link, done } = request;
  const [approve, changes] = message.actions;
  const title: Block = { type: 'section', text: { type: 'mrkdwn', text: `*<${link}|${plainText(message.title)}>*\n${plainText(message.detail)}` } };
  if (request.poster) title.accessory = { type: 'image', image_url: request.poster, alt_text: message.title };
  const blocks: Block[] = [{ type: 'section', text: { type: 'mrkdwn', text: plainText(message.text) } }, title];
  if (done.length) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*What was done*\n${done.map(line => `• ${plainText(line)}`).join('\n')}` } });
  blocks.push({
    type: 'actions',
    elements: [
      { type: 'button', text: { type: 'plain_text', text: 'Watch the video' }, url: link, action_id: 'bmv_open' },
      opts.interactive
        ? { type: 'button', style: 'primary', text: { type: 'plain_text', text: approve }, action_id: APPROVE_ACTION, value: `${request.projectId}:${request.token}` }
        : { type: 'button', style: 'primary', text: { type: 'plain_text', text: approve }, url: link, action_id: APPROVE_ACTION },
      { type: 'button', text: { type: 'plain_text', text: changes }, url: link, action_id: CHANGES_ACTION },
    ],
  });
  // `text` is what a notification and a screen reader get.
  return { ...(opts.channel ? { channel: opts.channel } : {}), text: `${message.text} ${message.title} (${message.detail}) ${link}`, blocks };
}

const SENT_NOT = 'Slack did not take the request, so it was not sent there. Copy the link and pass it on.';

export function slackNotifier(settings: SlackSettings = slackSettings(), send: typeof fetch = fetch): Notifier {
  return {
    id: 'slack',
    connected: () => slackReady(settings),
    async sendApproval(request): Promise<Delivery> {
      if (!slackReady(settings)) return { sent: false, via: 'slack', reason: 'Slack is not connected, so the request was not sent there. Copy the link and pass it on.' };
      try {
        if (settings.token && settings.channel) {
          const res = await send(`${settings.api}/chat.postMessage`, {
            method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', authorization: `Bearer ${settings.token}` },
            body: JSON.stringify(approvalPayload(request, { channel: settings.channel, interactive: settings.interactive })), signal: AbortSignal.timeout(10_000),
          });
          const answer = await res.json().catch(() => null) as { ok?: boolean; error?: string } | null;
          if (!res.ok || !answer?.ok) { console.error(`[slack] chat.postMessage answered ${res.status} ${answer?.error ?? ''}`); return { sent: false, via: 'slack', reason: SENT_NOT }; }
          return { sent: true, via: 'slack' };
        }
        // An incoming webhook cannot carry buttons that act, only links.
        const res = await send(settings.webhook!, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(approvalPayload(request)), signal: AbortSignal.timeout(10_000) });
        if (!res.ok) { console.error(`[slack] the webhook answered ${res.status}`); return { sent: false, via: 'slack', reason: SENT_NOT }; }
        return { sent: true, via: 'slack' };
      } catch (err) {
        console.error('[slack]', err);
        return { sent: false, via: 'slack', reason: 'Slack could not be reached, so the request was not sent there. Copy the link and pass it on.' };
      }
    },
  };
}
