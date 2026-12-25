import { useSyncExternalStore } from 'react';
import { STEP_KEYS, type StepKey } from '@bmv/shared';

export type Route =
  | { name: 'home' }
  | { name: 'workflows' }
  | { name: 'editor'; id: string; step: StepKey }
  /** The approver's own page. It needs nothing but its address. */
  | { name: 'approve'; id: string; token: string };

const isStep = (s: string | undefined): s is StepKey => (STEP_KEYS as readonly string[]).includes(s ?? '');

export function parseRoute(hash: string): Route {
  const [, a, b, c] = hash.replace(/^#/, '').split('/');
  if (a === 'p' && b) return { name: 'editor', id: decodeURIComponent(b), step: isStep(c) ? c : 'cut' };
  if (a === 'approve' && b && c) return { name: 'approve', id: decodeURIComponent(b), token: decodeURIComponent(c) };
  if (a === 'workflows') return { name: 'workflows' };
  return { name: 'home' };
}

export function hrefOf(route: Route): string {
  if (route.name === 'editor') return `#/p/${encodeURIComponent(route.id)}/${route.step}`;
  if (route.name === 'approve') return `#/approve/${encodeURIComponent(route.id)}/${encodeURIComponent(route.token)}`;
  return route.name === 'workflows' ? '#/workflows' : '#/';
}

export function go(route: Route): void {
  location.hash = hrefOf(route);
}

const subscribe = (cb: () => void) => {
  addEventListener('hashchange', cb);
  return () => removeEventListener('hashchange', cb);
};

/** The route as a string, so React only re-renders when it really changes. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  return parseRoute(hash);
}

const LAST = 'bmv:last-project';
/** The video the Editor tab goes back to. */
export const lastProjectId = () => localStorage.getItem(LAST);
export const rememberProject = (id: string) => localStorage.setItem(LAST, id);
