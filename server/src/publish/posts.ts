import fs from 'node:fs/promises';
import {
  connectionFor, exportShape, plannedTime, postText, scheduleChannels,
  type Project, type SchedulePost,
} from '@bmv/shared';
import { absolute } from '../config';
import { NOT_CONNECTED, PostError, connectorForChannel } from '../engines/post';
import { allProjects, readProject, setStep, updateProject } from '../store/projects';

/**
 * The posts of an approved video: one per chosen channel, their rolled-up state, and what happens when a post's time comes.
 * The rules are section 5 of docs/API-NEXT.md, and the pure parts are the shared ones (`scheduleChannels`, `plannedTime`).
 */

/** The schedule's own state and the project's, from its posts. Only an approved video has posts. */
export function settle(p: Project): Project {
  if (p.approval.state !== 'approved') return p;
  const posts = p.schedule.posts ?? [];
  if (!posts.length) return setStep({ ...p, status: 'needs-you', schedule: { ...p.schedule, state: 'none', at: undefined, posts: [] } }, 'schedule', 'needs-you', 'Nowhere yet');
  const state = posts.some(x => x.state === 'failed') ? 'failed' : posts.every(x => x.state === 'posted') ? 'posted' : 'scheduled';
  const words = state === 'failed' ? 'Did not post' : state === 'posted' ? 'Posted' : 'Scheduled';
  return setStep({ ...p, status: state === 'failed' ? 'needs-you' : state, schedule: { ...p.schedule, state } }, 'schedule', state === 'failed' ? 'failed' : 'done', words);
}

/** One post per chosen channel, at the time the schedule asks for. Posts that already went out, or failed, stay as they are. */
export function plan(p: Project, now: Date): Project {
  // "As soon as approved" keeps the moment it was first planned for, so adding a channel later does not move it.
  // A time still ahead is left over from "on a set day": switching to "as soon as approved" means now.
  const kept = p.schedule.state !== 'none' && p.schedule.when !== 'weekly' && p.schedule.at && new Date(p.schedule.at) <= now ? p.schedule.at : undefined;
  const at = kept ?? plannedTime(p.schedule, now)?.toISOString() ?? now.toISOString();
  const had = p.schedule.posts ?? [];
  const posts: SchedulePost[] = scheduleChannels(p.schedule).map(channel => {
    const old = had.find(x => x.channel === channel);
    return old && old.state !== 'scheduled' ? old : { channel, state: 'scheduled', at };
  });
  return settle({ ...p, schedule: { ...p.schedule, at, posts } });
}

/** What decides the plan. When one of these changes on an approved video, its posts are planned again. */
export const planKey = (p: Project): string => JSON.stringify([scheduleChannels(p.schedule), p.schedule.when, p.schedule.day, p.schedule.time]);

const changePost = (p: Project, channel: string, next: (post: SchedulePost) => SchedulePost): Project =>
  settle({ ...p, schedule: { ...p.schedule, posts: p.schedule.posts?.map(x => (x.channel === channel ? next(x) : x)) } });

/** The finished file a post sends: the project's own shape, else the newest file. Null when it is not on disk. */
async function finishedFile(p: Project): Promise<string | null> {
  const file = p.export.files?.[exportShape(p)]?.file ?? p.export.file;
  return file && (await fs.stat(absolute(file)).catch(() => null)) ? file : null;
}

/** POST_UNCONNECTED=fail: a post whose channel is not connected is marked as failed when its time comes, instead of waiting. */
const failUnconnected = (): boolean => process.env.POST_UNCONNECTED === 'fail';

/**
 * A post's time has come. Connected: it goes out and is marked `posted` with the real time. Not connected: it waits
 * as it is (the screen says so), and nothing is ever marked posted that did not go out. A real attempt that fails is
 * marked `failed` with one plain sentence and the button that puts it right.
 */
async function send(id: string, channel: string): Promise<void> {
  const connector = connectorForChannel(channel);
  if (!(await connector.connected())) {
    if (failUnconnected()) await updateProject(id, p => changePost(p, channel, x => (x.state === 'scheduled' ? { ...x, state: 'failed', error: NOT_CONNECTED, fix: 'connect' } : x)));
    return;
  }
  let outcome: Partial<SchedulePost> & Pick<SchedulePost, 'state'>;
  try {
    const p = await readProject(id);
    if (!p.schedule.posts?.some(x => x.channel === channel && x.state === 'scheduled')) return;
    const file = await finishedFile(p);
    if (!file) throw new PostError('The finished video is missing.', 'export');
    const text = postText(p);
    const result = await connector.post({ project: p, channel, file: absolute(file), mediaPath: file, title: text.title, description: text.description });
    outcome = { state: 'posted', at: new Date().toISOString(), ...(result.url ? { url: result.url } : {}) };
  } catch (err) {
    if (!(err instanceof PostError)) console.error(`[post ${id} ${channel}]`, err);
    outcome = err instanceof PostError
      ? { state: 'failed', error: err.message, fix: err.fix }
      : { state: 'failed', error: `${connectionFor(channel)} did not take the video.`, fix: 'retry' };
  }
  await updateProject(id, p => changePost(p, channel, x => (x.state === 'scheduled' ? { channel, at: x.at, ...outcome } : x)));
}

/** Posts whose time has come, across every video. Returns how many were looked at. Called by the scheduler, and after a retry. */
export async function tick(now: Date = new Date(), only?: string): Promise<number> {
  let due = 0;
  for (const p of await allProjects()) {
    if (only && p.id !== only) continue;
    if (p.approval.state !== 'approved') continue;
    for (const post of p.schedule.posts ?? []) {
      if (post.state !== 'scheduled' || !post.at || new Date(post.at).getTime() > now.getTime()) continue;
      due++;
      await send(p.id, post.channel).catch(err => console.error(`[post ${p.id} ${post.channel}]`, err));
    }
  }
  return due;
}

let timer: NodeJS.Timeout | null = null;

/** Looks for due posts every few seconds while the server runs (SCHEDULER_SECONDS, default 20). */
export function startScheduler(): () => void {
  const every = Math.max(1, Number(process.env.SCHEDULER_SECONDS ?? 20)) * 1000;
  let busy = false;
  timer ??= setInterval(() => {
    if (busy) return;
    busy = true;
    void tick().catch(err => console.error('[scheduler]', err)).finally(() => { busy = false; });
  }, every);
  timer.unref();
  return () => { if (timer) clearInterval(timer); timer = null; };
}

/** "Try again": the post goes back to scheduled, and out at once when its time has passed. */
export async function retryPost(id: string, channel: string, now: Date = new Date()): Promise<Project> {
  await updateProject(id, p => changePost(p, channel, x => ({ channel, state: 'scheduled', at: x.at ?? now.toISOString() })));
  await tick(now, id);
  return updateProject(id, p => p, { touch: false });
}

/** The person posted it by hand. */
export const markPosted = (id: string, channel: string, now: Date = new Date()): Promise<Project> =>
  updateProject(id, p => changePost(p, channel, () => ({ channel, state: 'posted', at: now.toISOString() })));
