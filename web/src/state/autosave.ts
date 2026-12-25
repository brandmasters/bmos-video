import type { Project } from '@bmv/shared';
import { api, ConflictError } from '../api';
import { adoptServer, unsavedKey, useEditor } from './editor';

const QUIET_MS = 1000;
const RETRY_MS = 3000;

let timer = 0;
let busy = false;

function keepLocally(doc: Project): void {
  try {
    localStorage.setItem(unsavedKey(doc.id), JSON.stringify(doc));
  } catch {
    // The browser's store is full. The save to the server still runs.
  }
}

function schedule(ms: number): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), ms);
}

async function flush(): Promise<void> {
  if (busy) { schedule(QUIET_MS); return; }
  const { history, saved, phase, base } = useEditor.getState();
  const doc = history?.present;
  if (!doc || phase !== 'ready' || doc === saved) return;
  busy = true;
  useEditor.setState({ sending: doc });
  try {
    await api.saveProject(doc, base ?? undefined);
    const now = useEditor.getState();
    if (now.id !== doc.id) return;
    // The server now holds this copy, under this save time (unless it has already told us of a newer one).
    const marks = now.base === base ? { base: doc.updatedAt, serverCopy: doc } : {};
    if (now.history?.present === doc) {
      localStorage.removeItem(unsavedKey(doc.id));
      useEditor.setState({ saved: doc, save: 'saved', ...marks });
    } else {
      useEditor.setState({ saved: doc, ...marks });
      schedule(QUIET_MS);
    }
  } catch (err) {
    if (useEditor.getState().id !== doc.id) return;
    if (err instanceof ConflictError) {
      // The server's copy has moved on. If it only finished a job, its parts are taken, every edit is kept and the save
      // runs again. If the video was edited in another window, that copy is shown and the person is told (`adoptServer`).
      try {
        adoptServer(await api.getProject(doc.id), true);
        if (useEditor.getState().history?.present !== useEditor.getState().saved) schedule(QUIET_MS);
        return;
      } catch {
        // Could not read the server's copy either; the retry below tries again.
      }
    }
    useEditor.setState({ save: 'retry' });
    schedule(RETRY_MS);
  } finally {
    busy = false;
    if (useEditor.getState().sending === doc) useEditor.setState({ sending: null });
  }
}

/** Saves the document about a second after the last change, and keeps it in the browser until the save lands. */
export function startAutosave(): void {
  useEditor.subscribe((state, before) => {
    const doc = state.history?.present;
    if (!doc || state.phase !== 'ready' || doc === before.history?.present && state.phase === before.phase) return;
    if (doc === state.saved) return;
    keepLocally(doc);
    if (state.save !== 'saving') useEditor.setState({ save: 'saving' });
    schedule(QUIET_MS);
  });
}

/**
 * Saves what is waiting right now and resolves when the server has it (or after a few tries, when it cannot be reached).
 * Called before anything the server does with its own copy of the video: making the file, sending it for a yes,
 * making a version. Without it the server would work from the copy of a second ago.
 */
export async function saveNow(): Promise<boolean> {
  for (let tries = 0; tries < 20; tries++) {
    const { history, saved, phase } = useEditor.getState();
    if (!history || phase !== 'ready' || history.present === saved) return true;
    if (busy) { await new Promise(r => setTimeout(r, 100)); continue; }
    clearTimeout(timer);
    await flush();
    if (useEditor.getState().save === 'retry') return false;
  }
  return useEditor.getState().history?.present === useEditor.getState().saved;
}
