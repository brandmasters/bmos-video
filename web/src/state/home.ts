import { create } from 'zustand';
import { api, type ProjectSummary } from '../api';
import { showToast } from './toast';

interface HomeState {
  /** null until the first answer. */
  projects: ProjectSummary[] | null;
  failed: boolean;
  /** Removed by the user, waiting for the Undo to pass before the server is told. */
  leaving: string[];
}

export const useHome = create<HomeState>(() => ({ projects: null, failed: false, leaving: [] }));

export async function refreshProjects(): Promise<void> {
  try {
    const projects = await api.listProjects();
    useHome.setState({ projects, failed: false });
  } catch {
    useHome.setState(s => ({ failed: true, projects: s.projects }));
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
