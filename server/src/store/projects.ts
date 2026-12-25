import fs from 'node:fs/promises';
import path from 'node:path';
import { emptyProject, newId, projectDurations, type Project, type ProjectStatus, type StepState } from '@bmv/shared';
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
}

export const POSTER = 'poster.jpg';

const fileOf = (id: string): string => path.join(projectDir(id), 'project.json');

/** Writes the temp file first, then renames it, so a crash never leaves half a document. */
export async function writeJson(file: string, data: unknown): Promise<void> {
  const temp = `${file}.${process.pid}.tmp`;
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

/** Saves the document. `tell` sends it to open browser tabs; leave it off when the browser itself is the one saving. */
export async function writeProject(p: Project, tell = true): Promise<Project> {
  await writeJson(fileOf(p.id), p);
  if (tell) publish({ event: 'project', data: p });
  return p;
}

/** Changes the stored document on the server's side (a job step) and tells the browser. */
export async function updateProject(id: string, change: (p: Project) => Project): Promise<Project> {
  return writeProject({ ...change(await readProject(id)), updatedAt: new Date().toISOString() });
}

export async function createProject(title: string, workflowId?: string): Promise<Project> {
  const p = emptyProject(newId('p'), title);
  await fs.mkdir(projectDir(p.id), { recursive: true });
  return writeProject(workflowId ? { ...p, workflowId } : p);
}

export async function deleteProject(id: string): Promise<void> {
  if (!isSafeId(id)) throw new NotFoundError();
  await fs.rm(projectDir(id), { recursive: true, force: true });
  publish({ event: 'project', data: { id, deleted: true } });
}

async function allProjects(): Promise<Project[]> {
  const ids = await fs.readdir(projectsDir()).catch(() => [] as string[]);
  const found = await Promise.all(ids.map(id => readProject(id).catch(() => null)));
  return found.filter((p): p is Project => p !== null);
}

export async function listProjects(): Promise<ProjectSummary[]> {
  return (await allProjects())
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(p => ({
      id: p.id, title: p.title, status: p.status, duration: projectDurations(p).out, updatedAt: p.updatedAt,
      thumb: p.media ? mediaPath(p.id, POSTER) : null, steps: p.steps,
    }));
}

/** Files a job makes while it works. Any still here after a restart belong to a job that was cut short. */
const WORK_FILES = /^(audio\.wav|captions\.ass|export\.filter|look\.cube|gfx-\d+-[ab]\d{3}\.png|export-\d+\.mp4)$/;

/**
 * After a restart no job is running. A video still marked as importing was cut short, so say so;
 * and half-made files (an export that never finished) are cleared away.
 */
export async function recover(): Promise<void> {
  for (const p of await allProjects()) {
    const finished = p.export.file ? path.basename(p.export.file) : null;
    for (const name of await fs.readdir(projectDir(p.id))) {
      if (WORK_FILES.test(name) && name !== finished) await fs.rm(path.join(projectDir(p.id), name), { force: true });
    }
    if (p.status === 'importing') await writeProject(failed(p, 'The import was stopped before it finished. Add the video again.'));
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
