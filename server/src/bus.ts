import { EventEmitter } from 'node:events';
import type { Job, StepEvent } from '@bmv/shared';

/** A project changed: which one, and the save time it has now. The screens read the project again; the document itself is not sent. */
export interface ProjectChanged { id: string; updatedAt?: string; deleted?: true }

export interface ServerEvent { event: 'job' | 'project' | 'step'; data: Job | ProjectChanged | StepEvent }

const emitter = new EventEmitter();
emitter.setMaxListeners(0);

/** Tells every open browser tab about a job or a project that changed on the server. */
export const publish = (e: ServerEvent): void => { emitter.emit('event', e); };

/** Returns a function that stops listening. */
export function subscribe(listener: (e: ServerEvent) => void): () => void {
  emitter.on('event', listener);
  return () => emitter.off('event', listener);
}
