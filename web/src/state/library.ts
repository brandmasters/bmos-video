import { create } from 'zustand';
import { defaultWorkflows, type Workflow } from '@bmv/shared';
import { api } from '../api';

export const useLibrary = create<{ workflows: Workflow[] }>(() => ({ workflows: defaultWorkflows() }));

/** The saved workflows. Until the server answers (or if it has none yet) the three built-in ones are shown. */
export async function loadLibrary(): Promise<void> {
  try {
    const { workflows } = await api.getLibrary();
    if (workflows?.length) useLibrary.setState({ workflows });
  } catch {
    // Keep the built-in workflows.
  }
}

export function useWorkflowName(id: string | undefined): string | null {
  return useLibrary(s => s.workflows.find(w => w.id === id)?.name ?? null);
}
