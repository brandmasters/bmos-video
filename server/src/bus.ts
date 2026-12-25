import { EventEmitter } from 'node:events';
import type { Job, Project, StepEvent } from '@bmv/shared';

export interface ServerEvent { event: 'job' | 'project' | 'step'; data: Job | Project | StepEvent | { id: string; deleted: true } }

const emitter = new EventEmitter();
emitter.setMaxListeners(0);

/** Tells every open browser tab about a job or a project that changed on the server. */
export const publish = (e: ServerEvent): void => { emitter.emit('event', e); };

/** Returns a function that stops listening. */
export function subscribe(listener: (e: ServerEvent) => void): () => void {
  emitter.on('event', listener);
  return () => emitter.off('event', listener);
}
