import { defaultWorkflows, newId, projectDurations, type Job, type Project } from '@bmv/shared';
import { ConflictError, type Api, type ApiEvents, type Created, type Library, type ProjectSummary } from '../types';
import { mockMediaReady, mockMediaUrl } from './mockVideo';
import { MOCK_FILES, sampleProject } from './sampleProject';

const STORE = 'bmv:mock:projects';
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

const read = (): Project[] => JSON.parse(localStorage.getItem(STORE) ?? '[]') as Project[];
const write = (list: Project[]) => localStorage.setItem(STORE, JSON.stringify(list));

const listeners = new Set<ApiEvents>();
const jobs = new Map<string, Job>();
// An import that a reload interrupted is finished here, so no mock video is left "getting ready" for ever.
write(read().map(p => (p.status === 'importing' ? { ...p, status: 'needs-you' as const } : p)));

const LIBRARY = 'bmv:mock:library';
/** The sample library: the three workflows, and one look saved by the team, as in the approved design. */
const sampleLibrary = (): Library => ({
  workflows: defaultWorkflows(),
  looks: [{ id: 'look-brand', name: 'Brand look', by: 'the team', warmth: 0.06, contrast: 0.16, saturation: 0.35, tint: -0.04, fade: 0 }],
});
let library: Library = JSON.parse(localStorage.getItem(LIBRARY) ?? 'null') as Library | null ?? sampleLibrary();

function tell(job: Job): void {
  jobs.set(job.id, job);
  listeners.forEach(l => l.onJob(job));
}

function put(project: Project): void {
  write([project, ...read().filter(p => p.id !== project.id)]);
  listeners.forEach(l => l.onProject({ id: project.id }));
}

/** A pretend import: the same labels the server uses, while the mock video is really being made. */
async function runImport(project: Project, job: Job): Promise<void> {
  const labels = ['Making a light copy', 'Drawing the sound', 'Listening to the speech', 'Finding fillers and retakes'];
  tell({ ...job, state: 'running', label: labels[0]! });
  await mockMediaReady(f => tell({ ...job, state: 'running', label: labels[0]!, progress: f * 0.55 }));
  for (let i = 1; i < labels.length; i++) {
    tell({ ...job, state: 'running', label: labels[i]!, progress: 0.55 + i * 0.12 });
    await wait(260);
  }
  put(project);
  tell({ ...job, state: 'done', progress: 1, label: 'Ready' });
}

function create(title?: string, workflowId?: string): Created {
  const id = newId('p');
  const project = sampleProject(id, title, workflowId);
  const job: Job = { id: newId('job'), projectId: id, kind: 'import', state: 'queued', progress: 0, label: 'Waiting to start' };
  put({ ...project, status: 'importing' });
  void runImport(project, job);
  return { project: { ...project, status: 'importing' }, job };
}

function summary(p: Project): ProjectSummary {
  return { id: p.id, title: p.title, status: p.status, duration: projectDurations(p).out, updatedAt: p.updatedAt, thumb: p.media ? MOCK_FILES.poster : null, steps: p.steps };
}

async function runExport(id: string, job: Job): Promise<void> {
  for (let i = 1; i <= 10; i++) {
    await wait(140);
    tell({ ...job, state: 'running', label: 'Making the video', progress: i / 10 });
  }
  const p = read().find(x => x.id === id);
  if (p) put({ ...p, export: { ...p.export, file: MOCK_FILES.proxy, renderedAt: new Date().toISOString() }, updatedAt: new Date().toISOString() });
  tell({ ...job, state: 'done', progress: 1, label: 'Ready' });
}

function find(id: string): Project {
  const p = read().find(x => x.id === id);
  if (!p) throw new Error(`No project ${id}`);
  return p;
}

export const mockApi: Api = {
  health: async () => ({ ok: true, version: 'mock', ffmpeg: false, engine: 'sample' }),

  async listProjects() {
    const list = read();
    if (list.some(p => p.status !== 'importing')) await mockMediaReady();
    return list.map(summary);
  },

  upload(file, opts, onProgress) {
    let stopped = false;
    const done = (async () => {
      for (let i = 1; i <= 8; i++) {
        await wait(90);
        if (stopped) throw new DOMException('Upload stopped', 'AbortError');
        onProgress(i / 8);
      }
      return create(opts.title ?? file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), opts.workflowId);
    })();
    return { done, cancel: () => { stopped = true; } };
  },

  createSample: async () => create(),

  async getProject(id) {
    const p = find(id);
    if (p.status !== 'importing') await mockMediaReady();
    return p;
  },

  async saveProject(project) {
    await wait(120);
    const stored = read().find(p => p.id === project.id);
    if (stored && stored.updatedAt > project.updatedAt) throw new ConflictError();
    put(project);
  },

  async deleteProject(id) { write(read().filter(p => p.id !== id)); },

  async transcribe(id) {
    const job: Job = { id: newId('job'), projectId: id, kind: 'transcribe', state: 'done', progress: 1, label: 'Ready' };
    tell(job);
    return { job };
  },

  async exportProject(id) {
    const job: Job = { id: newId('job'), projectId: id, kind: 'export', state: 'queued', progress: 0, label: 'Waiting to start' };
    tell(job);
    void runExport(id, job);
    return { job };
  },

  async getJob(id) {
    const job = jobs.get(id);
    if (!job) throw new Error(`No job ${id}`);
    return job;
  },

  // Like the server, the mock counts how many videos use each workflow.
  getLibrary: async () => ({ ...library, workflows: library.workflows.map(w => ({ ...w, usedOn: read().filter(p => p.workflowId === w.id).length })) }),
  saveLibrary: async next => { library = next; localStorage.setItem(LIBRARY, JSON.stringify(next)); },

  events(handlers) {
    listeners.add(handlers);
    return () => { listeners.delete(handlers); };
  },

  mediaUrl: mockMediaUrl,
};
