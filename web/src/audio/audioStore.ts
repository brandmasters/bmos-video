/**
 * Where a picked audio file is kept.
 *
 * With the real server that is the server: the file is uploaded (`POST /api/projects/:id/audio`, or
 * `/api/library/audio` for a workflow's own track), the clip points at its path in the media folder, and the finished
 * video has the music in it. In mock mode there is no server, so the file stays in this browser (IndexedDB) and the
 * clip points at `local:<id>`.
 *
 * A `local:` clip can also come from a video made before music was uploaded. It still plays here from the browser's
 * copy, and `moveToServer` uploads that copy the first time the video is opened, so its export has the music too.
 */
import { api, isMock } from '../api';

const DB = 'bmv-audio', STORE = 'files', LOCAL = 'local:';

/** Kept as plain bytes: Safari in a private window refuses to store a Blob. */
interface Kept { id: string; name: string; type: string; bytes: ArrayBuffer }

/** What a clip needs to point at a kept file. `waveform` is the server's drawing of its sound, when there is one. */
export interface KeptTrack { file: string; duration?: number; waveform?: string }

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

/** The server's drawing of a file's sound sits beside it. */
export const waveformOf = (ref: string): string | null => (isLocal(ref) ? null : `${ref}.waveform.json`);

const kept = async (ref: string): Promise<Kept | undefined> => run<Kept | undefined>('readonly', s => s.get(ref.slice(LOCAL.length)));

export const audioStore = {
  /**
   * Keeps a file and returns the reference to put on the clip (`AudioClip.file`).
   * `projectId` is the video the track is for; null keeps it with the workflows. `id` names it in mock mode.
   */
  async put(id: string, file: File, projectId: string | null): Promise<KeptTrack> {
    if (isMock) {
      const bytes = await file.arrayBuffer();
      await run('readwrite', s => s.put({ id, name: file.name, type: file.type, bytes } satisfies Kept));
      return { file: LOCAL + id };
    }
    const stored = await api.uploadAudio(projectId, file);
    return { file: stored.file, duration: stored.duration, waveform: stored.waveform };
  },

  /** The file behind a reference, or null when it is not there (deleted, or added in another browser before uploads). */
  async blob(ref: string): Promise<Blob | null> {
    if (!isLocal(ref)) {
      const res = await fetch(api.mediaUrl(ref));
      return res.ok ? res.blob() : null;
    }
    const found = await kept(ref);
    return found ? new Blob([found.bytes], { type: found.type }) : null;
  },

  /** An address a media element can play. The caller revokes it when done. */
  async url(ref: string): Promise<string | null> {
    if (!isLocal(ref)) return api.mediaUrl(ref);
    const blob = await this.blob(ref);
    return blob ? URL.createObjectURL(blob) : null;
  },

  /**
   * A track kept only in this browser, uploaded to the server so the export can use it. Returns the new reference,
   * or null when the file is not in this browser or the upload did not work (the clip then stays as it is).
   */
  async moveToServer(ref: string, projectId: string | null): Promise<KeptTrack | null> {
    if (isMock || !isLocal(ref)) return null;
    try {
      const found = await kept(ref);
      if (!found) return null;
      const stored = await api.uploadAudio(projectId, new File([found.bytes], found.name || 'track.mp3', { type: found.type }));
      return { file: stored.file, duration: stored.duration, waveform: stored.waveform };
    } catch {
      return null;
    }
  },

  /**
   * Lets a file go. On the server this is refused while a saved video or workflow still uses it, so it is safe to ask
   * as soon as nothing on screen points at the file any more. `keepalive` lets the request outlive a closing page.
   */
  async delete(ref: string, opts?: { keepalive?: boolean }): Promise<void> {
    try {
      if (isLocal(ref)) await run('readwrite', s => s.delete(ref.slice(LOCAL.length)));
      else if (!isMock) await api.deleteAudio(ref, opts);
    } catch {
      // Still in use, or the server is away: the server clears unused tracks away by itself after a day.
    }
  },
};
