import type { Job, Project, StepEvent } from '@bmv/shared';
import { ApiError, ConflictError, GoneError, type Api, type Created, type Library, type ProjectChanged, type StoredSound } from './types';

/** The server's own plain sentence for a refusal (`{ "error": "..." }`), when it sent one. */
async function saidBy(res: Response): Promise<string | undefined> {
  try {
    const data = JSON.parse(await res.text()) as { error?: unknown };
    return typeof data.error === 'string' && data.error.trim() ? data.error.trim() : undefined;
  } catch {
    return undefined;
  }
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (res.status === 409) throw new ConflictError(await saidBy(res));
  if (res.status === 404 && path.startsWith('/api/approvals/')) throw new GoneError();
  if (!res.ok) throw new ApiError(res.status, await saidBy(res), `${init?.method ?? 'GET'} ${path} answered ${res.status}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const approvalPath = (id: string, token: string) => `/api/approvals/${encodeURIComponent(id)}/${encodeURIComponent(token)}`;
const body = (data: unknown): RequestInit => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

/** `POST /api/projects/sample` may answer with the project alone or with `{ project, job }`. */
function asCreated(data: Created | Project): Created {
  return 'project' in data ? data : { project: data };
}

export const httpApi: Api = {
  health: () => json('/api/health'),
  listProjects: () => json('/api/projects'),

  upload(file, opts, onProgress) {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    if (opts.title) form.append('title', opts.title);
    if (opts.workflowId) form.append('workflowId', opts.workflowId);
    // Fields first, file last: the server streams the file to disk as it arrives.
    form.append('file', file, file.name);
    const done = new Promise<Created>((resolve, reject) => {
      xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText) as Created);
        else reject(new Error(`Upload answered ${xhr.status}`));
      };
      xhr.onerror = () => reject(new Error('The upload did not reach the server'));
      xhr.onabort = () => reject(new DOMException('Upload stopped', 'AbortError'));
    });
    xhr.open('POST', '/api/projects');
    xhr.send(form);
    return { done, cancel: () => xhr.abort() };
  },

  createSample: async () => asCreated(await json<Created | Project>('/api/projects/sample', { method: 'POST' })),
  getProject: id => json(`/api/projects/${id}`),
  saveProject: async (project, base) => {
    await json(`/api/projects/${project.id}`, { method: 'PUT', headers: { 'content-type': 'application/json', ...(base ? { 'x-base': base } : {}) }, body: JSON.stringify(project) });
  },
  deleteProject: async (id, opts) => { await json(`/api/projects/${id}`, { method: 'DELETE', keepalive: opts?.keepalive }); },
  transcribe: id => json(`/api/projects/${id}/transcribe`, { method: 'POST' }),
  exportProject: (id, opts) => json(`/api/projects/${id}/export`, { method: 'POST', ...body(opts ?? {}) }),
  sendForApproval: (id, data) => json(`/api/projects/${id}/approval/send`, { method: 'POST', ...body(data) }),
  cancelApproval: id => json(`/api/projects/${id}/approval/cancel`, { method: 'POST' }),
  getApproval: (id, token) => json(approvalPath(id, token)),
  approve: (id, token) => json(`${approvalPath(id, token)}/approve`, { method: 'POST' }),
  askForChanges: (id, token, notes) => json(`${approvalPath(id, token)}/changes`, { method: 'POST', ...body({ notes }) }),
  getConnections: () => json('/api/connections'),
  retryPost: (id, channel) => json(`/api/projects/${id}/schedule/retry`, { method: 'POST', ...body({ channel }) }),
  markPosted: (id, channel) => json(`/api/projects/${id}/schedule/posted`, { method: 'POST', ...body({ channel }) }),
  repurpose: (id, data) => json(`/api/projects/${id}/repurpose`, { method: 'POST', ...body(data) }),
  uploadAudio(projectId, file) {
    const form = new FormData();
    form.append('file', file, file.name);
    return json<StoredSound>(projectId ? `/api/projects/${projectId}/audio` : '/api/library/audio', { method: 'POST', body: form });
  },
  deleteAudio: async (file, opts) => {
    // "projects/<id>/music-….mp3" or "library/music-….mp3"
    const project = /^projects\/([^/]+)\/([^/]+)$/.exec(file), shared = /^library\/([^/]+)$/.exec(file);
    const path = project ? `/api/projects/${project[1]}/audio/${encodeURIComponent(project[2]!)}` : shared ? `/api/library/audio/${encodeURIComponent(shared[1]!)}` : null;
    if (path) await json(path, { method: 'DELETE', keepalive: opts?.keepalive });
  },
  getJob: id => json(`/api/jobs/${id}`),
  getLibrary: () => json('/api/library'),
  saveLibrary: async (library: Library) => { await json('/api/library', { method: 'PUT', ...body(library) }); },

  events(handlers) {
    const source = new EventSource('/api/events');
    source.addEventListener('job', e => handlers.onJob(JSON.parse((e as MessageEvent<string>).data) as Job));
    source.addEventListener('project', e => handlers.onProject(JSON.parse((e as MessageEvent<string>).data) as ProjectChanged));
    source.addEventListener('step', e => handlers.onStep?.(JSON.parse((e as MessageEvent<string>).data) as StepEvent));
    return () => source.close();
  },

  mediaUrl: path => '/media/' + path.split('/').map(encodeURIComponent).join('/'),
};
