import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { CONNECTIONS } from '@bmv/shared';
import { notifyConnections } from '../engines/notify';
import { APPROVE_ACTION } from '../engines/notify/slack';
import { connectorFor } from '../engines/post';
import { PlainError } from '../errors';
import { approve, askForChanges, cancelApproval, getApproval, sendForApproval } from '../publish/approval';
import { markPosted, retryPost } from '../publish/posts';
import { readProject } from '../store/projects';

type WithId = { Params: { id: string } };
type WithToken = { Params: { projectId: string; token: string } };

/** A post of this video on this channel, or plain words. */
async function channelOf(id: string, body: { channel?: unknown } | undefined): Promise<string> {
  const channel = typeof body?.channel === 'string' ? body.channel : '';
  const p = await readProject(id);
  if (!p.schedule.posts?.some(x => x.channel === channel)) throw new PlainError('This video has no post planned for that channel.');
  return channel;
}

/** True when the request really came from Slack: its signature over the exact bytes it sent, made with the app's signing secret. */
export function slackSigned(secret: string, timestamp: string, raw: string, signature: string, nowSeconds: number = Date.now() / 1000): boolean {
  if (!secret || !/^\d+$/.test(timestamp) || Math.abs(nowSeconds - Number(timestamp)) > 300) return false;
  const mine = Buffer.from(`v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${raw}`).digest('hex')}`);
  const theirs = Buffer.from(signature);
  return mine.length === theirs.length && timingSafeEqual(mine, theirs);
}

/** Approval, the posts, the connections: sections 4 and 5 of docs/API-NEXT.md. */
export function publishRoutes(app: FastifyInstance): void {
  // `x-approval-delivery` says whether the request really went out: "slack" when Slack took it, "none" when nothing is
  // connected or the place refused it (then `x-approval-note` holds the plain reason), "editor" when it stays in the editor.
  app.post<WithId & { Body?: { approver?: string; via?: string } }>('/api/projects/:id/approval/send', async (req, reply) => {
    const { project, delivery, link } = await sendForApproval(req.params.id, req.body ?? {});
    reply.header('x-approval-delivery', delivery.sent ? delivery.via : delivery.via === 'editor' ? 'editor' : 'none').header('x-approval-link', link);
    if (delivery.reason) reply.header('x-approval-note', encodeURIComponent(delivery.reason));
    return project;
  });

  app.post<WithId>('/api/projects/:id/approval/cancel', req => cancelApproval(req.params.id));

  // The approver's page. The token is the only key; these three give away nothing but the view.
  app.get<WithToken>('/api/approvals/:projectId/:token', req => getApproval(req.params.projectId, req.params.token));
  app.post<WithToken>('/api/approvals/:projectId/:token/approve', req => approve(req.params.projectId, req.params.token));
  app.post<WithToken & { Body?: { notes?: unknown } }>('/api/approvals/:projectId/:token/changes', req => askForChanges(req.params.projectId, req.params.token, req.body?.notes));

  app.post<WithId & { Body?: { channel?: string } }>('/api/projects/:id/schedule/retry', async req => retryPost(req.params.id, await channelOf(req.params.id, req.body)));
  app.post<WithId & { Body?: { channel?: string } }>('/api/projects/:id/schedule/posted', async req => markPosted(req.params.id, await channelOf(req.params.id, req.body)));

  app.get('/api/connections', async () => {
    const notify = notifyConnections();
    return {
      connections: await Promise.all(CONNECTIONS.map(async c => {
        if (c.kind === 'approval') return { id: c.id, connected: c.id === 'slack' ? notify.slack : notify.email };
        const connector = connectorFor(c.id);
        const connected = !!(await connector.connected());
        const account = connected ? connector.account?.() : undefined;
        return { id: c.id, connected, ...(account ? { account } : {}) };
      })),
    };
  });

  // Slack's buttons, when Slack can reach this server (SLACK_SIGNING_SECRET is set). Slack sends a form with one field, `payload`.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, body));
  app.post<{ Body?: string }>('/api/slack/actions', async (req, reply) => {
    const raw = typeof req.body === 'string' ? req.body : '';
    const secret = process.env.SLACK_SIGNING_SECRET?.trim() ?? '';
    if (!slackSigned(secret, String(req.headers['x-slack-request-timestamp'] ?? ''), raw, String(req.headers['x-slack-signature'] ?? ''))) return reply.code(401).send({ error: 'This did not come from Slack.' });
    let action: { action_id?: string; value?: string } | undefined;
    try {
      action = (JSON.parse(new URLSearchParams(raw).get('payload') ?? '{}') as { actions?: { action_id?: string; value?: string }[] }).actions?.[0];
    } catch { action = undefined; }
    if (action?.action_id !== APPROVE_ACTION || !action.value) return { ok: true };
    const [projectId, token] = action.value.split(':');
    try {
      await approve(projectId ?? '', token ?? '');
      return { response_type: 'ephemeral', replace_original: false, text: 'Approved. Thank you.' };
    } catch {
      return { response_type: 'ephemeral', replace_original: false, text: 'This request is not open any more.' };
    }
  });
}
