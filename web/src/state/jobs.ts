import { create } from 'zustand';
import type { Job } from '@bmv/shared';
import { api } from '../api';

interface JobsState {
  /** The newest job of each kind for each project, keyed `projectId:kind`. */
  jobs: Record<string, Job>;
  /** Goes up whenever the server says a project changed, so lists know to refresh. */
  projectTick: number;
  changedProject: string | null;
}

export const useJobs = create<JobsState>(() => ({ jobs: {}, projectTick: 0, changedProject: null }));

export const jobKey = (projectId: string, kind: Job['kind']) => `${projectId}:${kind}`;

export function noteJob(job: Job): void {
  useJobs.setState(s => ({ jobs: { ...s.jobs, [jobKey(job.projectId, job.kind)]: job } }));
}

export function useJob(projectId: string, kind: Job['kind']): Job | undefined {
  return useJobs(s => s.jobs[jobKey(projectId, kind)]);
}

/** A job that is still going, of any kind, for the Home cards. */
export function useLiveJob(projectId: string): Job | undefined {
  return useJobs(s => Object.values(s.jobs).find(j => j.projectId === projectId && (j.state === 'queued' || j.state === 'running')));
}

export function startEvents(): void {
  api.events({
    onJob: noteJob,
    onProject: p => useJobs.setState(s => ({ projectTick: s.projectTick + 1, changedProject: p.id })),
  });
}
