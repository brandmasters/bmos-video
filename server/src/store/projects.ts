import fs from 'node:fs/promises';
import path from 'node:path';
import { emptyProject, newId, projectDurations, type Project, type ProjectStatus, type StepKey, type StepState, type StepStatus } from '@bmv/shared';
import { publish } from '../bus';
import { isSafeId, mediaPath, projectDir, projectsDir } from '../config';
import { NotFoundError } from '../errors';

/** One row of `GET /api/projects`. */
export interface ProjectSummary {
  id: string;
  title: string;
  status: ProjectStatus;
  /** Length of the finished video, after cuts. */
  duration: number;
  updatedAt: string;
  /** Picture for the card, relative to the media folder. */
  thumb: string | null;
  steps: StepState[];
  workflowId?: string;
  /** A version made by Repurpose: the project it was made from, and the channel it is for. */
  parentId?: string;
  channel?: string;
  /** The planned time while scheduled; the time the last post went out once posted. */
  postAt: string | null;
}

export const POSTER = 'poster.jpg';

const fileOf = (id: string): string => path.join(projectDir(id), 'project.json');

/** Writes the temp file first, then renames it, so a crash never leaves half a document. */
export async function writeJson(file: string, data: unknown): Promise<void> {
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(temp, JSON.stringify(data));
  await fs.rename(temp, file);
}

export async function readProject(id: string): Promise<Project> {
  if (!isSafeId(id)) throw new NotFoundError();
  try {
    return JSON.parse(await fs.readFile(fileOf(id), 'utf8')) as Project;
  } catch {
    throw new NotFoundError();
  }
}

/** Saves the document. `tell` lets every open browser tab know it changed (they read it again). */
export async function writeProject(p: Project, tell = true): Promise<Project> {
  await writeJson(fileOf(p.id), p);
  if (tell) publish({ event: 'project', data: { id: p.id, updatedAt: p.updatedAt } });
  return p;
}

const lines = new Map<string, Promise<unknown>>();

/**
 * One change at a time for each video: the work reads the stored document, changes it and writes it back before the
 * next one starts. A job, the approver's page, the scheduler and the browser's save can all arrive in the same moment;
 * without this, one of them would write over another's change.
 */
export function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
  const before = lines.get(id) ?? Promise.resolve();
  const mine = before.then(work, work);
  const settled = mine.catch(() => undefined);
  lines.set(id, settled);
  void settled.then(() => { if (lines.get(id) === settled) lines.delete(id); });
  return mine;
}

/**
 * Changes the stored document on the server's side and tells the browser.
 * `touch: false` leaves `updatedAt` alone, so a browser tab that is editing this video can still save its own copy.
 */
export function updateProject(id: string, change: (p: Project) => Project | Promise<Project>, opts: { touch?: boolean } = {}): Promise<Project> {
  return inTurn(id, async () => {
    const stored = await readProject(id);
    const next = await change(stored);
    // Nothing changed: nothing is written, and nobody is told.
    if (next === stored) return stored;
    return writeProject(opts.touch === false ? next : { ...next, updatedAt: new Date().toISOString() });
  });
}

/** A project with one step's status and the few words under its name changed. */
export const setStep = (p: Project, key: StepKey, status: StepStatus, summary: string): Project =>
  ({ ...p, steps: p.steps.map(s => (s.key === key ? { key, status, summary } : s)) });

export async function createProject(title: string, workflowId?: string): Promise<Project> {
  const p = emptyProject(newId('p'), title);
  await fs.mkdir(projectDir(p.id), { recursive: true });
  return writeProject(workflowId ? { ...p, workflowId } : p);
}

/** The project folder that holds a video's recording: its own, or for a version made by Repurpose, the first video's. */
export function mediaHome(p: Pick<Project, 'id' | 'media'>): string {
  const m = /^projects\/([A-Za-z0-9_-]{1,64})\//.exec(p.media?.file ?? '');
  return m ? m[1]! : p.id;
}

/** The recording and what was made from it at import. Versions of the video play these same files. */
const SHARED_FILES = /^(source\.[a-z0-9]{1,5}|proxy\.mp4|waveform\.json|thumbs\.jpg|poster\.jpg)$/;

/**
 * Deletes a video. A recording that another version still plays is kept: only this video's own files go
 * (its document, its exports, its music), and the recording goes when the last video that uses it is deleted.
 */
export async function deleteProject(id: string): Promise<void> {
  if (!isSafeId(id)) throw new NotFoundError();
  const mine = await readProject(id).catch(() => null);
  const others = (await allProjects()).filter(p => p.id !== id);
  const usedBy = (home: string): boolean => others.some(p => mediaHome(p) === home);
  if (usedBy(id)) {
    for (const name of await fs.readdir(projectDir(id)).catch(() => [] as string[])) {
      if (!SHARED_FILES.test(name)) await fs.rm(path.join(projectDir(id), name), { recursive: true, force: true });
    }
  } else {
    await fs.rm(projectDir(id), { recursive: true, force: true });
  }
  // The last version of a video whose original was deleted earlier: the recording has no one left.
  const home = mine ? mediaHome(mine) : id;
  if (home !== id && !usedBy(home) && !(await fs.stat(fileOf(home)).catch(() => null))) await fs.rm(projectDir(home), { recursive: true, force: true });
  publish({ event: 'project', data: { id, deleted: true } });
}

export async function allProjects(): Promise<Project[]> {
  const ids = await fs.readdir(projectsDir()).catch(() => [] as string[]);
  const found = await Promise.all(ids.map(id => readProject(id).catch(() => null)));
  return found.filter((p): p is Project => p !== null);
}

/** When the last post really went out. */
const lastPosted = (p: Project): string | null =>
  (p.schedule.posts ?? []).filter(x => x.state === 'posted' && x.at).map(x => x.at!).sort().pop() ?? p.schedule.at ?? null;

export const summaryOf = (p: Project): ProjectSummary => ({
  id: p.id, title: p.title, status: p.status, duration: projectDurations(p).out, updatedAt: p.updatedAt,
  thumb: p.media ? mediaPath(mediaHome(p), POSTER) : null, steps: p.steps,
  workflowId: p.workflowId, parentId: p.parentId, channel: p.channel,
  postAt: p.schedule.state === 'none' ? null : p.schedule.state === 'posted' ? lastPosted(p) : p.schedule.at ?? null,
});

export async function listProjects(): Promise<ProjectSummary[]> {
  return (await allProjects()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(summaryOf);
}

/** Files a job makes while it works. Any still here after a restart belong to a job that was cut short. */
const WORK_FILES = /^(audio\.wav|captions\.ass|export\.filter|sound\.filter|look\.cube|gain-\d+\.f32|sfx-\d+\.wav|gfx-\d+-[ab]\d{3}\.png|export-\d+\.mp4|.*\.tmp)$/;

/**
 * After a restart no job is running. A video still marked as importing was cut short, so say so; one that was editing
 * itself stops where it was, openable; and half-made files (an export that never finished) are cleared away.
 */
export async function recover(): Promise<void> {
  for (const p of await allProjects()) {
    const finished = new Set([p.export.file, ...Object.values(p.export.files ?? {}).map(f => f.file)].filter((f): f is string => !!f).map(f => path.basename(f)));
    for (const name of await fs.readdir(projectDir(p.id))) {
      if (WORK_FILES.test(name) && !finished.has(name)) await fs.rm(path.join(projectDir(p.id), name), { force: true });
    }
    if (p.status === 'importing') await writeProject(failed(p, 'The import was stopped before it finished. Add the video again.'));
    else if (p.status === 'editing-itself') {
      await writeProject({
        ...p, status: 'needs-you', updatedAt: new Date().toISOString(),
        steps: p.steps.map(s => (s.status === 'working' ? { ...s, status: 'failed', summary: 'The editor was stopped before this step finished.' } : s)),
      });
    }
  }
}

/** The document after a job failed: still openable when there is a picture to play. */
export function failed(p: Project, message: string): Project {
  return {
    ...p,
    status: p.media ? 'needs-you' : 'failed',
    steps: p.steps.map(s => (s.key === 'cut' ? { ...s, status: 'failed', summary: message } : s)),
    updatedAt: new Date().toISOString(),
  };
}
