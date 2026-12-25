import { create } from 'zustand';
import type { ProjectStatus, StepEvent } from '@bmv/shared';
import { api, type ProjectSummary } from '../api';
import { showToast } from './toast';

interface HomeState {
  /** null until the first answer. */
  projects: ProjectSummary[] | null;
  failed: boolean;
  /** Removed by the user, waiting for the Undo to pass before the server is told. */
  leaving: string[];
  /** Which videos Home shows: all of them, or one state. */
  filter: HomeFilter;
}

export type HomeFilter = 'all' | 'editing-itself' | 'needs-you' | 'scheduled' | 'posted';

/** The filter a video falls under. One that is still coming in counts as editing itself; one that did not work needs you. */
export function filterOf(status: ProjectStatus): Exclude<HomeFilter, 'all'> | null {
  if (status === 'importing' || status === 'editing-itself') return 'editing-itself';
  if (status === 'needs-you' || status === 'failed') return 'needs-you';
  return status === 'scheduled' || status === 'posted' ? status : null;
}

export const useHome = create<HomeState>(() => ({ projects: null, failed: false, leaving: [], filter: 'all' }));
export const setFilter = (filter: HomeFilter) => useHome.setState({ filter });

const withStep = (projects: ProjectSummary[] | null, e: StepEvent): ProjectSummary[] | null =>
  projects?.map(p => (p.id === e.projectId
    ? { ...p, status: p.status === 'importing' ? 'editing-itself' : p.status, steps: p.steps.map(x => (x.key === e.key ? { key: e.key, status: e.status, summary: e.summary } : x)) }
    : p)) ?? null;

/** Steps the server told us about lately, with when they arrived: a list that was asked for before then is older. */
let lately: { at: number; e: StepEvent }[] = [];
/** Only the newest request for the list is believed: answers can come back in another order than they were asked. */
let asked = 0;
/** How many requests for the list have not answered yet. */
let waiting = 0;

/** A step of a video that is editing itself changed: the card shows it at once, without asking for the whole list. */
export function noteStep(e: StepEvent): void {
  lately = [...lately.filter(x => performance.now() - x.at < 15000), { at: performance.now(), e }];
  // A card that is still coming in does not know its workflow's steps yet: ask for the list rather than count on a guess.
  if (useHome.getState().projects?.some(p => p.id === e.projectId && p.status === 'importing')) { if (!waiting) void refreshProjects(); return; }
  useHome.setState(s => ({ projects: withStep(s.projects, e) }));
}

export async function refreshProjects(): Promise<void> {
  const mine = ++asked, started = performance.now();
  waiting++;
  try {
    const projects = await api.listProjects().finally(() => { waiting--; });
    // A newer request is on its way: its answer is the one to show, so a card never steps backwards.
    if (mine !== asked) return;
    // Steps that arrived while this list was on its way are newer than the list.
    useHome.setState({ projects: lately.filter(x => x.at >= started).reduce<ProjectSummary[] | null>((list, x) => withStep(list, x.e), projects), failed: false });
  } catch {
    if (mine === asked) useHome.setState(s => ({ failed: true, projects: s.projects }));
  }
}

/** Takes the video off the page at once. It is deleted for good only when the Undo toast has gone. */
export function removeProject(p: ProjectSummary): void {
  const stay = () => useHome.setState(s => ({ leaving: s.leaving.filter(id => id !== p.id) }));
  useHome.setState(s => ({ leaving: [...s.leaving, p.id] }));
  showToast(
    `“${p.title}” removed`,
    { label: 'Undo', run: stay },
    () => {
      api.deleteProject(p.id, { keepalive: true })
        .then(() => useHome.setState(s => ({ projects: s.projects?.filter(x => x.id !== p.id) ?? null })))
        .catch(() => showToast('That video could not be removed. It is back in your list.'))
        .finally(stay);
    },
  );
}
