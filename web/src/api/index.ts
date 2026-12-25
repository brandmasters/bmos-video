import { httpApi } from './http';
import type { Api } from './types';

export * from './types';

/** Mock mode serves a sample project made in the browser, so the app runs with no server. */
export const isMock = import.meta.env.VITE_MOCK === '1' || new URLSearchParams(location.search).get('mock') === '1';

let current: Api = httpApi;

/** Called once before the app renders. The mock is loaded only when asked for, so it stays out of the real app. */
export async function startApi(): Promise<void> {
  if (isMock) current = (await import('./mock/mockApi')).mockApi;
}

export const api: Api = new Proxy({} as Api, {
  get: (_target, key: keyof Api) => current[key],
});
