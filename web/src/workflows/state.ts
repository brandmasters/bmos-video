import { create } from 'zustand';
import { duplicateWorkflow, newWorkflow, normalizeWorkflow, validateWorkflow, type StepKey, type Workflow, type WorkflowContext, type WorkflowIssue } from '@bmv/shared';
import { saveWorkflows, useLibrary } from '../state/library';
import { showToast } from '../state/toast';

interface WorkflowsState {
  picked: string | null;
  step: StepKey;
  /** Workflows that were changed here and not saved yet, by id. */
  drafts: Record<string, Workflow>;
  saving: boolean;
}

const DRAFTS = 'bmv:workflow-drafts';
function keptDrafts(): Record<string, Workflow> {
  try { return JSON.parse(localStorage.getItem(DRAFTS) ?? '{}') as Record<string, Workflow>; } catch { return {}; }
}

export const useWorkflows = create<WorkflowsState>(() => ({ picked: null, step: 'cut', drafts: keptDrafts(), saving: false }));
// Unsaved changes outlive a reload, like an unsaved edit to a video does.
useWorkflows.subscribe(s => { try { localStorage.setItem(DRAFTS, JSON.stringify(s.drafts)); } catch { /* the browser's store is full */ } });

const same = (a: Workflow, b: Workflow): boolean => JSON.stringify(a) === JSON.stringify(b);
const saved = (): Workflow[] => useLibrary.getState().workflows.map(normalizeWorkflow);

/** The library as the builder shows it: each workflow with its unsaved changes on top. */
export function shown(workflows: Workflow[], drafts: Record<string, Workflow>): Workflow[] {
  return workflows.map(w => { const draft = drafts[w.id]; return draft ? { ...draft, usedOn: w.usedOn ?? 0 } : normalizeWorkflow(w); });
}

export const context = (all: Workflow[]): WorkflowContext => ({ looks: useLibrary.getState().looks, workflows: all });

export const pickWorkflow = (id: string) => useWorkflows.setState({ picked: id });
export const pickStep = (step: StepKey) => useWorkflows.setState({ step });

/** Changes one workflow. Nothing reaches the library until "Save workflow". */
export function edit(id: string, change: (w: Workflow) => Workflow): void {
  const { drafts } = useWorkflows.getState();
  const stored = saved().find(w => w.id === id);
  if (!stored) return;
  const next = change(drafts[id] ?? stored);
  const rest = { ...drafts };
  if (same({ ...next, usedOn: stored.usedOn }, stored)) delete rest[id]; else rest[id] = next;
  useWorkflows.setState({ drafts: rest });
}

export function editStep(id: string, key: StepKey, patch: { on?: boolean; choice?: Workflow['steps'][number]['choice'] }): void {
  edit(id, w => ({ ...w, steps: w.steps.map(s => (s.key === key ? { ...s, on: key === 'approval' ? true : patch.on ?? s.on, choice: { ...s.choice, ...patch.choice } } : s)) }));
}

function dropDraft(id: string): void {
  const rest = { ...useWorkflows.getState().drafts };
  delete rest[id];
  useWorkflows.setState({ drafts: rest });
}

const OFFLINE = 'That could not be saved. Check that the editor is running, then try again.';

/** "Save workflow": checks it, keeps it in the library, and says so. Returns what stopped it, if anything did. */
export async function saveWorkflow(id: string): Promise<WorkflowIssue[]> {
  const { drafts } = useWorkflows.getState();
  const all = shown(useLibrary.getState().workflows, drafts);
  const w = all.find(x => x.id === id);
  if (!w || !drafts[id]) return [];
  const stops = validateWorkflow(w, context(all)).filter(i => i.level === 'stop');
  if (stops.length) {
    if (stops[0]!.step) pickStep(stops[0]!.step);
    showToast(stops[0]!.text);
    return stops;
  }
  useWorkflows.setState({ saving: true });
  const ok = await saveWorkflows(saved().map(x => (x.id === id ? { ...w, name: w.name.trim() } : x)));
  useWorkflows.setState({ saving: false });
  if (!ok) { showToast(OFFLINE); return []; }
  dropDraft(id);
  showToast(`“${w.name.trim()}” saved. New videos will use it.`);
  return [];
}

/** Adding, copying and removing happen at once and offer Undo. */
async function replace(next: Workflow[], say: string, undo: () => void): Promise<boolean> {
  const before = saved();
  if (!(await saveWorkflows(next))) { showToast(OFFLINE); return false; }
  showToast(say, { label: 'Undo', run: () => { undo(); void saveWorkflows(before); } });
  return true;
}

export async function addWorkflow(): Promise<void> {
  const before = useWorkflows.getState().picked;
  const fresh = newWorkflow(saved());
  if (await replace([...saved(), fresh], `“${fresh.name}” added`, () => useWorkflows.setState({ picked: before }))) useWorkflows.setState({ picked: fresh.id, step: 'cut' });
}

export async function copyWorkflow(w: Workflow): Promise<void> {
  const before = useWorkflows.getState().picked;
  const copy = duplicateWorkflow(w, saved());
  const list = saved();
  const at = list.findIndex(x => x.id === w.id);
  list.splice(at + 1, 0, copy);
  if (await replace(list, `“${copy.name}” added`, () => useWorkflows.setState({ picked: before }))) useWorkflows.setState({ picked: copy.id });
}

export async function removeWorkflow(w: Workflow): Promise<void> {
  const list = saved();
  if (list.length < 2) { showToast('Keep at least one workflow. Add another before removing this one.'); return; }
  const draft = useWorkflows.getState().drafts[w.id];
  const at = list.findIndex(x => x.id === w.id);
  const next = list.filter(x => x.id !== w.id);
  const ok = await replace(next, `“${w.name}” removed`, () => useWorkflows.setState(s => ({ picked: w.id, drafts: draft ? { ...s.drafts, [w.id]: draft } : s.drafts })));
  if (!ok) return;
  dropDraft(w.id);
  useWorkflows.setState({ picked: next[Math.min(at, next.length - 1)]?.id ?? null });
}
