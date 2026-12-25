import { create } from 'zustand';
import type { Job } from '@bmv/shared';
import { api } from '../api';
import { noteStep } from './home';

interface JobsState {
  /** The newest job of each kind for each project, keyed `projectId:kind`. */
  jobs: Record<string, Job>;
  /** Goes up whenever the server says a project changed, so lists know to refresh. */
  projectTick: number;
  /** The tick at which each project last changed on the server. Kept per project, so two changes in one breath are both seen. */
  changedAt: Record<string, number>;
}

export const useJobs = create<JobsState>(() => ({ jobs: {}, projectTick: 0, changedAt: {} }));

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
    onStep: noteStep,
    onProject: p => useJobs.setState(s => ({ projectTick: s.projectTick + 1, changedAt: { ...s.changedAt, [p.id]: s.projectTick + 1 } })),
  });
}
