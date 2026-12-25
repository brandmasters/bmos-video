import { create } from 'zustand';
import { BUILT_IN_LOOKS, defaultWorkflows, type Brand, type SavedLook, type Workflow } from '@bmv/shared';
import { api, type Library } from '../api';

interface LibraryState {
  workflows: Workflow[];
  /** Everything the server keeps under "looks". It may list the built-in looks too; `savedLooks` leaves those out. */
  looks: SavedLook[];
  brand: Brand;
}

export const useLibrary = create<LibraryState>(() => ({ workflows: defaultWorkflows(), looks: [], brand: {} }));

/** Until the server keeps the brand kit itself, the logo is also kept in this browser. */
const BRAND = 'bmv:brand';
function localBrand(): Brand {
  try { return JSON.parse(localStorage.getItem(BRAND) ?? '{}') as Brand; } catch { return {}; }
}

/** The saved workflows and looks. Until the server answers (or if it has none yet) the three built-in workflows are shown. */
export async function loadLibrary(): Promise<void> {
  try {
    const { workflows, looks, brand } = await api.getLibrary();
    useLibrary.setState({ ...(workflows?.length ? { workflows } : {}), looks: looks ?? [], brand: brand ?? localBrand() });
  } catch {
    // Keep the built-in workflows.
  }
}

function keep(patch: Partial<LibraryState>): void {
  useLibrary.setState(patch);
  const { workflows, looks, brand } = useLibrary.getState();
  const library: Library = { workflows, looks, brand };
  try { localStorage.setItem(BRAND, JSON.stringify(brand)); } catch { /* the browser's store is full; the server still gets it */ }
  void api.saveLibrary(library).catch(() => { /* kept on screen; the next change sends it again */ });
}

const builtIn = (l: SavedLook) => l.builtIn || BUILT_IN_LOOKS.some(b => b.id === l.id);

/** Looks people saved, without the built-in ones. */
export const savedLooks = (looks: SavedLook[]): SavedLook[] => looks.filter(l => !builtIn(l));

export function useWorkflowName(id: string | undefined): string | null {
  return useLibrary(s => s.workflows.find(w => w.id === id)?.name ?? null);
}

export const currentLooks = (): SavedLook[] => useLibrary.getState().looks;
export const setLooks = (looks: SavedLook[]): void => keep({ looks });
export const addLook = (look: SavedLook): void => keep({ looks: [...currentLooks(), look] });
export const renameLook = (id: string, name: string): void => keep({ looks: currentLooks().map(l => (l.id === id ? { ...l, name } : l)) });
export const removeLook = (id: string): void => keep({ looks: currentLooks().filter(l => l.id !== id) });
export const setBrand = (brand: Brand): void => keep({ brand });

/** Replaces the workflows and waits for the server, so the screen can say whether they were kept. */
export async function saveWorkflows(workflows: Workflow[]): Promise<boolean> {
  const before = useLibrary.getState().workflows;
  useLibrary.setState({ workflows });
  const { looks, brand } = useLibrary.getState();
  try {
    await api.saveLibrary({ workflows, looks, brand });
    return true;
  } catch {
    if (useLibrary.getState().workflows === workflows) useLibrary.setState({ workflows: before });
    return false;
  }
}
