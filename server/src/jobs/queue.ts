import { newId, type Id, type Job } from '@bmv/shared';
import { publish } from '../bus';
import { PlainError, plain } from '../errors';

/** What a running job may do: report how far it is, in plain words. */
export type Report = (progress: number, label?: string) => void;

interface Work { job: Job; run: (report: Report) => Promise<void>; onFail?: (message: string) => Promise<void> }

const jobs = new Map<Id, Job>();
const waiting: Work[] = [];
let busy = false;

export const getJob = (id: Id): Job | undefined => jobs.get(id);

/** True while a job of this kind is queued or running for the project. */
export const hasJob = (projectId: Id, kind: Job['kind']): boolean =>
  [...jobs.values()].some(j => j.projectId === projectId && j.kind === kind && (j.state === 'queued' || j.state === 'running'));

function set(job: Job, patch: Partial<Job>): void {
  Object.assign(job, patch);
  publish({ event: 'job', data: { ...job } });
}

async function next(): Promise<void> {
  if (busy) return;
  const work = waiting.shift();
  if (!work) return;
  busy = true;
  const { job } = work;
  set(job, { state: 'running' });
  let told = 0;
  try {
    await work.run((progress, label) => {
      const changed = label !== undefined && label !== job.label;
      // Progress arrives many times a second; four updates a second is plenty for a progress bar.
      if (!changed && Date.now() - told < 250) { job.progress = progress; return; }
      told = Date.now();
      set(job, { progress: Math.min(1, Math.max(0, progress)), ...(label === undefined ? {} : { label }) });
    });
    set(job, { state: 'done', progress: 1 });
  } catch (err) {
    // A failure written for people is shown to them; anything behind it or unexpected goes to the log for whoever runs the server.
    if (!(err instanceof PlainError) || err.cause) console.error(`[job ${job.kind} ${job.projectId}]`, err);
    const message = plain(err, 'Something went wrong while working on this video. Try again.');
    await work.onFail?.(message).catch(e => console.error(e));
    set(job, { state: 'failed', error: message });
  } finally {
    busy = false;
    void next();
  }
}

/** Adds a job to the line. Jobs run one at a time, in the order they came. */
export function enqueue(projectId: Id, kind: Job['kind'], label: string, run: Work['run'], onFail?: Work['onFail'], more: Pick<Job, 'aspect'> = {}): Job {
  const job: Job = { id: newId('job'), projectId, kind, state: 'queued', progress: 0, label, ...more };
  jobs.set(job.id, job);
  waiting.push({ job, run, onFail });
  publish({ event: 'job', data: { ...job } });
  void next();
  return { ...job };
}

/** Resolves when the job has finished, either way. For tests and scripts. */
export function finished(id: Id): Promise<Job> {
  return new Promise(resolve => {
    const look = () => {
      const job = jobs.get(id);
      if (job && (job.state === 'done' || job.state === 'failed')) resolve({ ...job });
      else setTimeout(look, 100);
    };
    look();
  });
}
