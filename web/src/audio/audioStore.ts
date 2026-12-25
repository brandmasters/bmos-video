/**
 * Where a picked audio file is kept.
 *
 * For now that is this browser (IndexedDB), because the server has no audio upload yet. A clip then points at
 * `local:<id>`. When the server gains `POST /api/projects/:id/audio`, only this module changes: `put` uploads
 * and returns the media path, `blob` fetches it, and nothing else in the app needs to know.
 */
import { api } from '../api';

const DB = 'bmv-audio', STORE = 'files', LOCAL = 'local:';

/** Kept as plain bytes: Safari in a private window refuses to store a Blob. */
interface Kept { id: string; name: string; type: string; bytes: ArrayBuffer }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('The browser store did not open'));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('The browser store refused'));
      tx.onabort = () => reject(tx.error ?? new Error('The browser store refused'));
    });
  } finally {
    db.close();
  }
}

export const isLocal = (ref: string): boolean => ref.startsWith(LOCAL);

export const audioStore = {
  /** Keeps a file under `id` and returns the reference to put on the clip (`AudioClip.file`). */
  async put(id: string, file: Blob, name: string): Promise<string> {
    const bytes = await file.arrayBuffer();
    await run('readwrite', s => s.put({ id, name, type: file.type, bytes } satisfies Kept));
    return LOCAL + id;
  },

  /** The file behind a reference, or null when it is not here (added in another browser, or cleared). */
  async blob(ref: string): Promise<Blob | null> {
    if (!isLocal(ref)) {
      const res = await fetch(api.mediaUrl(ref));
      return res.ok ? res.blob() : null;
    }
    const kept = await run<Kept | undefined>('readonly', s => s.get(ref.slice(LOCAL.length)));
    return kept ? new Blob([kept.bytes], { type: kept.type }) : null;
  },

  /** An address a media element can play. The caller revokes it when done. */
  async url(ref: string): Promise<string | null> {
    if (!isLocal(ref)) return api.mediaUrl(ref);
    const blob = await this.blob(ref);
    return blob ? URL.createObjectURL(blob) : null;
  },

  async delete(ref: string): Promise<void> {
    if (isLocal(ref)) await run('readwrite', s => s.delete(ref.slice(LOCAL.length)));
  },
};
