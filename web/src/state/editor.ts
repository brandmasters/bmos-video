import { create } from 'zustand';
import { commit, historyOf, redo, sameServerParts, sameUserParts, undo, withServerParts, type History, type Project, type Range, type StepKey } from '@bmv/shared';
import { api } from '../api';
import { reflowCaptions } from '../lib/captionLines';
import { player } from '../player/player';
import { showToast } from './toast';

/** A run of words in the script, by position in `transcript.words`. `focus` is where the keyboard is. */
export interface WordSel { anchor: number; focus: number }
export type SaveState = 'saved' | 'saving' | 'retry';

interface EditorState {
  id: string | null;
  phase: 'loading' | 'ready' | 'getting-ready' | 'missing';
  history: History | null;
  /** The copy the server is known to hold. Anything else in `history.present` still has to be saved. */
  saved: Project | null;
  save: SaveState;
  /** The save time of the server's copy as last seen. Sent with every save, so the server can refuse one made from an older copy. */
  base: string | null;
  /** The server's copy as last seen, to tell "the server finished something" from "someone edited this in another window". */
  serverCopy: Project | null;
  /** The copy on its way to the server right now. */
  sending: Project | null;
  sel: WordSel | null;
  /** A stretch chosen on the timeline. */
  stretch: Range | null;
  zoom: number;
  snap: boolean;
  openTakes: Record<string, boolean>;
  /** Colour: the before-and-after line is on the video, and where it stands (share of the width from the left). */
  compare: boolean;
  split: number;
  /** The graphic chosen on the video, the timeline or the bench. */
  graphic: string | null;
  /** The music or sound effect chosen on the timeline or the bench. */
  clip: string | null;
  /** Voice: which sound the preview plays while "Clean voice" is on. Not part of the document. */
  listen: 'cleaned' | 'original';
}

const blank: EditorState = { id: null, phase: 'loading', history: null, saved: null, save: 'saved', base: null, serverCopy: null, sending: null, sel: null, stretch: null, zoom: 1, snap: true, openTakes: {}, compare: true, split: 0.35, graphic: null, clip: null, listen: 'cleaned' };

export const useEditor = create<EditorState>(() => blank);

export const unsavedKey = (id: string) => `bmv:unsaved:${id}`;

function unsavedCopy(id: string): Project | null {
  try {
    const raw = localStorage.getItem(unsavedKey(id));
    return raw ? (JSON.parse(raw) as Project) : null;
  } catch {
    return null;
  }
}

export async function openProject(id: string): Promise<void> {
  if (useEditor.getState().id === id && useEditor.getState().phase !== 'missing') return;
  player.reset();
  useEditor.setState({ ...blank, id });
  let server: Project;
  try {
    server = await api.getProject(id);
  } catch {
    if (useEditor.getState().id === id) useEditor.setState({ phase: 'missing' });
    return;
  }
  if (useEditor.getState().id !== id) return;
  if (!server.media || server.status === 'importing' || server.status === 'editing-itself') {
    useEditor.setState({ phase: 'getting-ready', history: historyOf(server), saved: server, base: server.updatedAt, serverCopy: server });
    return;
  }
  const local = unsavedCopy(id);
  const present = local && local.updatedAt > server.updatedAt ? withServerParts(local, server) : server;
  useEditor.setState({ phase: 'ready', history: historyOf(present), saved: server, base: server.updatedAt, serverCopy: server });
}

/**
 * A video that is still coming in, or editing itself, changed. While it is not ready the page only shows how far it is;
 * once it is ready it opens.
 */
export async function recheckProject(id: string): Promise<void> {
  let server: Project;
  try { server = await api.getProject(id); } catch { return; }
  if (useEditor.getState().id !== id) return;
  if (!server.media || server.status === 'importing' || server.status === 'editing-itself') useEditor.setState({ phase: 'getting-ready', history: historyOf(server), saved: server, base: server.updatedAt, serverCopy: server });
  else await reopenProject(id);
}

/** The video finished importing while its page was open. */
export async function reopenProject(id: string): Promise<void> {
  useEditor.setState({ id: null });
  await openProject(id);
}

export function closeProject(): void {
  useEditor.setState(blank);
}

/**
 * Every edit comes through here: one new document, one step of history, one Undo toast.
 * Caption lines follow the cuts, so they are laid out again in the same step.
 */
export function apply(change: (p: Project) => Project, say?: string, step?: StepKey, run?: string): boolean {
  const { history } = useEditor.getState();
  if (!history) return false;
  let next = change(history.present);
  if (next === history.present) return false;
  if (next.cuts !== history.present.cuts) next = reflowCaptions(next);
  if (step) next = markChanged(next, step);
  // A run of small changes to one thing (a slider being dragged, a title being typed) is one step of history.
  const sameRun = !!run && lastRun?.key === run && lastRun.doc === history.present && performance.now() - lastRun.at < RUN_MS;
  useEditor.setState({ history: sameRun ? { ...history, present: next, future: [] } : commit(history, next), sel: null, stretch: null });
  lastRun = run ? { key: run, doc: next, at: performance.now() } : null;
  if (say) showToast(say, { label: 'Undo', run: undoEdit });
  return true;
}

const RUN_MS = 1200;
let lastRun: { key: string; doc: Project; at: number } | null = null;

/** Adds something the app worked out by itself (the measured correction). Not an edit: no history step, no toast. */
export function amend(change: (p: Project) => Project): void {
  const { history } = useEditor.getState();
  if (!history) return;
  const next = change(history.present);
  if (next !== history.present) useEditor.setState({ history: { ...history, present: next } });
}

function markChanged(p: Project, key: StepKey): Project {
  return { ...p, steps: p.steps.map(s => (s.key === key ? { ...s, status: 'changed' as const } : s)) };
}

/** After undo or redo the document is an older object; it still needs the server's parts and a fresh save time. */
function travel(move: (h: History) => History): void {
  const { history } = useEditor.getState();
  if (!history) return;
  const moved = move(history);
  if (moved === history) return;
  const present = { ...withServerParts(moved.present, history.present), updatedAt: new Date().toISOString() };
  useEditor.setState({ history: { ...moved, present }, sel: null, stretch: null });
}

export const undoEdit = () => travel(undo);
export const redoEdit = () => travel(redo);

/**
 * A fresh copy of the open video came from the server: after an export, an approval, a post, a refused save, or because
 * the server said the video changed.
 *
 * When only the server's own parts moved (a file was made, someone approved), they are taken and every edit is kept.
 * No history step: it is not the user's edit.
 *
 * When what a person edits differs too, the video was changed in another window. Saving over that would lose their
 * work without a word, so the newer copy is shown instead, as one step of history: Undo brings this window's version
 * back, and it is then saved on purpose.
 *
 * `always` is for a refused save: even with nothing new to take, the document needs a fresh save time.
 */
export function adoptServer(server: Project, always = false): void {
  const { history, id, saved, serverCopy, sending, phase } = useEditor.getState();
  if (!history || id !== server.id || phase !== 'ready') return;
  const present = history.present;
  const known = sameUserParts(present, server) || (!!sending && sameUserParts(sending, server)) || (!!serverCopy && sameUserParts(serverCopy, server));
  if (!known) {
    const unsaved = present !== saved && !(serverCopy && sameUserParts(present, serverCopy));
    localStorage.removeItem(unsavedKey(server.id));
    lastRun = null;
    useEditor.setState({ history: commit(history, server), saved: server, save: 'saved', base: server.updatedAt, serverCopy: server, sel: null, stretch: null });
    showToast(
      unsaved ? 'This video was changed in another window. You now see that version, not yours.' : 'This video was changed in another window. You now see that version.',
      { label: unsaved ? 'Bring mine back' : 'Undo', run: undoEdit },
    );
    return;
  }
  const marks = { base: server.updatedAt, serverCopy: server };
  if (sameServerParts(present, server) && !always) { useEditor.setState(marks); return; }
  // Nothing of the user's is waiting to be saved: the server already holds exactly this, so no save is needed.
  if (present === saved && !always) {
    const next = { ...withServerParts(present, server), updatedAt: server.updatedAt };
    useEditor.setState({ history: { ...history, present: next }, saved: next, ...marks });
    return;
  }
  useEditor.setState({ history: { ...history, present: { ...withServerParts(present, server), updatedAt: new Date().toISOString() } }, ...marks });
}

export const setSel = (sel: WordSel | null) => useEditor.setState({ sel, stretch: null });
export const setStretch = (stretch: Range | null) => useEditor.setState({ stretch, sel: null });
export const setZoom = (zoom: number) => useEditor.setState({ zoom });
export const setCompare = (compare: boolean) => useEditor.setState({ compare });
export const setSplit = (split: number) => useEditor.setState({ split: Math.min(0.96, Math.max(0.04, split)) });
export const pickGraphic = (graphic: string | null) => useEditor.setState({ graphic });
export const pickClip = (clip: string | null) => useEditor.setState({ clip });
export const setListen = (listen: 'cleaned' | 'original') => useEditor.setState({ listen });
export const toggleSnap = () => useEditor.setState(s => ({ snap: !s.snap }));
export const toggleTakes = (groupId: string) => useEditor.setState(s => ({ openTakes: { ...s.openTakes, [groupId]: !s.openTakes[groupId] } }));

/** The open project. Only call inside the editor, which renders once a project is ready. */
export function useProject(): Project {
  const p = useEditor(s => s.history?.present);
  if (!p) throw new Error('No project is open');
  return p;
}

/** Reads the server's copy again and takes its parts. Called when the server says the open video changed. */
export async function refreshFromServer(id: string): Promise<void> {
  try {
    const server = await api.getProject(id);
    if (useEditor.getState().id === id && useEditor.getState().phase === 'ready') adoptServer(server);
  } catch {
    // The next change tries again.
  }
}
