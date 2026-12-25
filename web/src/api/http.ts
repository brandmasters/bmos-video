import type { Job, Project, StepEvent } from '@bmv/shared';
import { ConflictError, GoneError, type Api, type Created, type Library } from './types';

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (res.status === 409) throw new ConflictError();
  if (res.status === 404 && path.startsWith('/api/approvals/')) throw new GoneError();
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${path} answered ${res.status}`);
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
  saveProject: async project => { await json(`/api/projects/${project.id}`, { method: 'PUT', ...body(project) }); },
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
  getJob: id => json(`/api/jobs/${id}`),
  getLibrary: () => json('/api/library'),
  saveLibrary: async (library: Library) => { await json('/api/library', { method: 'PUT', ...body(library) }); },

  events(handlers) {
    const source = new EventSource('/api/events');
    source.addEventListener('job', e => handlers.onJob(JSON.parse((e as MessageEvent<string>).data) as Job));
    source.addEventListener('project', e => handlers.onProject(JSON.parse((e as MessageEvent<string>).data) as { id: string }));
    source.addEventListener('step', e => handlers.onStep?.(JSON.parse((e as MessageEvent<string>).data) as StepEvent));
    return () => source.close();
  },

  mediaUrl: path => '/media/' + path.split('/').map(encodeURIComponent).join('/'),
};
