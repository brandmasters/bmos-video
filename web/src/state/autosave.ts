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
  const { history, saved, phase } = useEditor.getState();
  const doc = history?.present;
  if (!doc || phase !== 'ready' || doc === saved) return;
  busy = true;
  try {
    await api.saveProject(doc);
    const now = useEditor.getState();
    if (now.id !== doc.id) return;
    if (now.history?.present === doc) {
      localStorage.removeItem(unsavedKey(doc.id));
      useEditor.setState({ saved: doc, save: 'saved' });
    } else {
      useEditor.setState({ saved: doc });
      schedule(QUIET_MS);
    }
  } catch (err) {
    if (useEditor.getState().id !== doc.id) return;
    if (err instanceof ConflictError) {
      // The server's copy is newer (it finished a job). Take its parts, keep every edit, and save again.
      try {
        adoptServer(await api.getProject(doc.id), true);
        return;
      } catch {
        // Could not read the server's copy either; the retry below tries again.
      }
    }
    useEditor.setState({ save: 'retry' });
    schedule(RETRY_MS);
  } finally {
    busy = false;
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
