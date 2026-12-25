import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import {
  approvalMessage, exportShape, newId, postPlan, projectDurations, whatWasDone,
  type ApprovalNote, type DoneLine, type PlannedPost, type Project, type SavedLook,
} from '@bmv/shared';
import { absolute, approvalLink, mediaPath, publicUrl } from '../config';
import { notifierFor, type Delivery } from '../engines/notify';
import { connectorForChannel } from '../engines/post';
import { NotFoundError, PlainError } from '../errors';
import { readLibrary } from '../store/library';
import { POSTER, mediaHome, readProject, setStep, updateProject } from '../store/projects';
import { plan } from './posts';

/** What the approver's page gets. It is all that page ever gets: never the whole project. */
export interface ApprovalView {
  projectId: string;
  title: string;
  approver: string;
  state: 'sent' | 'approved' | 'changes-asked';
  video: string | null;
  poster: string | null;
  aspect: string;
  duration: number;
  done: DoneLine[];
  posts: (PlannedPost & { connected?: boolean })[];
  notes: ApprovalNote[];
}

/** 32 letters and digits from the system's secure random source: not guessable, and a new one on every send. */
export const newToken = (): string => randomBytes(24).toString('base64url');

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** "This request is not open any more": the same answer for a wrong video, a wrong or old token, and a request taken back. */
class Gone extends PlainError {
  constructor() { super('This request is not open any more.', 404); }
}

/** The project an approval link opens, or `Gone`. */
function opened(p: Project | null, token: string): Project {
  if (!p || !p.approval.token || typeof token !== 'string' || !same(p.approval.token, token) || p.approval.state === 'not-sent') throw new Gone();
  return p;
}

const finishedFile = (p: Project): string | null => p.export.files?.[exportShape(p)]?.file ?? p.export.file ?? null;

async function viewOf(p: Project, looks: SavedLook[], now: Date): Promise<ApprovalView> {
  const posts = await Promise.all(postPlan(p, now).map(async x => ({ ...x, connected: !!(await connectorForChannel(x.channel).connected()) })));
  return {
    projectId: p.id, title: p.title, approver: p.approval.approver, state: p.approval.state as ApprovalView['state'],
    video: finishedFile(p), poster: p.media ? mediaPath(mediaHome(p), POSTER) : null, aspect: exportShape(p),
    duration: projectDurations(p).out, done: whatWasDone(p, { looks }), posts, notes: p.approval.notes ?? [],
  };
}

const looksNow = async (): Promise<SavedLook[]> => (await readLibrary()).looks ?? [];

/**
 * Sends the video for a yes: a new token, the request marked `sent`, and the message delivered when the place it goes
 * to is connected. When it is not, nothing is sent anywhere and `approval.delivery` on the document says so, with the
 * plain reason and the link: the editor shows them for the person to pass on.
 */
export async function sendForApproval(id: string, body: { approver?: unknown; via?: unknown }, now: Date = new Date()): Promise<Project> {
  const via = body.via === 'slack' || body.via === 'email' ? body.via : 'editor';
  const approver = typeof body.approver === 'string' ? body.approver.trim().slice(0, 120) : '';
  const before = await readProject(id);
  const file = finishedFile(before);
  if (!file || !(await fs.stat(absolute(file)).catch(() => null))) throw new PlainError('There is no finished video to send yet. Export it first.');
  const token = newToken(), at = now.toISOString();
  const link = approvalLink(id, token);
  const project = await updateProject(id, p => setStep({
    ...p, status: 'needs-you',
    approval: { approver, via, state: 'sent', token, sentAt: at, at, delivery: { sent: false, via, link } },
  }, 'approval', 'working', 'Sent'));
  if (via === 'editor') return project;
  const outside = /^https:\/\//.test(publicUrl());
  const told: Delivery = await notifierFor(via).sendApproval({
    message: approvalMessage(project, now), link, projectId: id, token,
    done: whatWasDone(project, { looks: await looksNow() }).map(line => line.text),
    // Slack loads the picture itself, so it is only offered when the editor can be reached from outside.
    ...(outside && project.media ? { poster: `${publicUrl()}/media/${mediaPath(mediaHome(project), POSTER)}` } : {}),
  });
  // What became of the message is kept on the document, so every screen (and a reload) says the same true thing.
  // `updatedAt` is left alone: this is the server's own part.
  return updateProject(id, p => (p.approval.token === token
    ? { ...p, approval: { ...p.approval, delivery: { sent: told.sent, via, link, ...(told.sent || !told.reason ? {} : { note: told.reason }) } } }
    : p), { touch: false });
}

/** Takes the request, or the yes, back. Nothing that already went out is undone. */
export async function cancelApproval(id: string, now: Date = new Date()): Promise<Project> {
  const p = await readProject(id);
  if (p.schedule.posts?.some(x => x.state === 'posted')) throw new PlainError('This video has already been posted, so the yes cannot be taken back.', 409);
  return updateProject(id, doc => setStep(setStep({
    ...doc, status: 'needs-you',
    approval: { approver: doc.approval.approver, via: doc.approval.via, state: 'not-sent', at: now.toISOString() },
    schedule: { ...doc.schedule, state: 'none', at: undefined, posts: undefined },
  }, 'approval', 'needs-you', 'Needs you'), 'schedule', 'waiting', doc.schedule.channel));
}

export async function getApproval(id: string, token: string, now: Date = new Date()): Promise<ApprovalView> {
  return viewOf(opened(await readProject(id).catch(() => null), token), await looksNow(), now);
}

/** The yes. Then the posts are planned. Approving twice changes nothing. */
export async function approve(id: string, token: string, now: Date = new Date()): Promise<ApprovalView> {
  opened(await readProject(id).catch(() => null), token);
  const p = await updateProject(id, doc => {
    opened(doc, token);
    if (doc.approval.state !== 'sent') return doc;
    return plan(setStep({ ...doc, approval: { ...doc.approval, state: 'approved', at: now.toISOString(), notes: undefined } }, 'approval', 'done', 'Approved'), now);
  }).catch(err => { if (err instanceof NotFoundError) throw new Gone(); throw err; });
  return viewOf(p, await looksNow(), now);
}

/** "Ask for changes": at least one note with words. Only an open request can be answered. */
export async function askForChanges(id: string, token: string, notes: unknown, now: Date = new Date()): Promise<ApprovalView> {
  opened(await readProject(id).catch(() => null), token);
  const kept: ApprovalNote[] = (Array.isArray(notes) ? notes : [])
    .filter((n): n is { text: string; tOut?: unknown } => !!n && typeof n === 'object' && typeof (n as { text?: unknown }).text === 'string' && !!(n as { text: string }).text.trim())
    .slice(0, 200)
    .map(n => ({ id: newId('note'), text: n.text.trim().slice(0, 2000), ...(typeof n.tOut === 'number' && Number.isFinite(n.tOut) && n.tOut >= 0 ? { tOut: n.tOut } : {}) }));
  if (!kept.length) throw new PlainError('Write at least one thing to change.');
  const p = await updateProject(id, doc => {
    opened(doc, token);
    if (doc.approval.state !== 'sent') return doc;
    return setStep({ ...doc, status: 'needs-you', approval: { ...doc.approval, state: 'changes-asked', at: now.toISOString(), notes: kept } }, 'approval', 'needs-you', 'Changes asked');
  });
  return viewOf(p, await looksNow(), now);
}

