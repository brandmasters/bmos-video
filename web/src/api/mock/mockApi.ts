import {
  connectionFor, defaultWorkflows, draftPostText, exportShape, findLook, keepBestTakes, newId, normalizeWorkflow, plannedTime, postPlan,
  projectDurations, removeFillers, scheduleChannels, scheduleFromChoice, setGraphicOn, sfxWhereItFits, shortenSilences, sizeName, stepOf, versionRoot,
  whatWasDone, withServerParts, CAPTION_STYLE_NAMES, STEP_KEYS,
  type CaptionStyleId, type Job, type Project, type SchedulePost, type StepKey, type StepStatus, type Workflow,
} from '@bmv/shared';
import { reflowCaptions } from '../../lib/captionLines';
import { removedShort } from '../../lib/words';
import { ConflictError, GoneError, type Api, type ApiEvents, type ApprovalView, type Created, type Library, type ProjectSummary } from '../types';
import { mockMediaReady, mockMediaUrl } from './mockVideo';
import { MOCK_FILES, rawSample, sampleProject } from './sampleProject';

const STORE = 'bmv:mock:projects';
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const now = () => new Date().toISOString();

const read = (): Project[] => JSON.parse(localStorage.getItem(STORE) ?? '[]') as Project[];
const write = (list: Project[]) => localStorage.setItem(STORE, JSON.stringify(list));

const listeners = new Set<ApiEvents>();
const jobs = new Map<string, Job>();
// A job that a reload interrupted is finished here, so no mock video is left "getting ready" or "editing itself" for ever.
write(read().map(p => (p.status === 'importing' || p.status === 'editing-itself' ? { ...p, status: 'needs-you' as const } : p)));

const LIBRARY = 'bmv:mock:library';
/** The sample library: the three workflows, and one look saved by the team, as in the approved design. */
const sampleLibrary = (): Library => ({
  workflows: defaultWorkflows(),
  looks: [{ id: 'look-brand', name: 'Brand look', by: 'the team', warmth: 0.06, contrast: 0.16, saturation: 0.35, tint: -0.04, fade: 0 }],
});
let library: Library = JSON.parse(localStorage.getItem(LIBRARY) ?? 'null') as Library | null ?? sampleLibrary();

/** Nothing is connected in mock mode. The checks can pretend one place is, to see the screens that follow. */
const CONNECTED = 'bmv:mock:connected';
const connected = (): string[] => JSON.parse(localStorage.getItem(CONNECTED) ?? '[]') as string[];

function tell(job: Job): void {
  jobs.set(job.id, job);
  listeners.forEach(l => l.onJob(job));
}

function put(project: Project): void {
  write([project, ...read().filter(p => p.id !== project.id)]);
  listeners.forEach(l => l.onProject({ id: project.id }));
}

/** Changes a stored project in place (its position in the list stays). */
/** When the last post really went out. */
const lastPosted = (p: Project): string | null => (p.schedule.posts ?? []).filter(x => x.state === 'posted' && x.at).map(x => x.at!).sort().pop() ?? p.schedule.at ?? null;

function change(id: string, edit: (p: Project) => Project): Project {
  const list = read();
  const at = list.findIndex(p => p.id === id);
  if (at < 0) throw new Error(`No project ${id}`);
  const next = { ...edit(list[at]!), updatedAt: now() };
  list[at] = next;
  write(list);
  listeners.forEach(l => l.onProject({ id }));
  return next;
}

// Another tab (the approval page on a phone, say) changed a project: tell this tab's screens.
addEventListener('storage', e => {
  if (e.key !== STORE) return;
  const before = new Map((JSON.parse(e.oldValue ?? '[]') as Project[]).map(p => [p.id, p.updatedAt]));
  for (const p of read()) if (before.get(p.id) !== p.updatedAt) listeners.forEach(l => l.onProject({ id: p.id }));
});

const setStep = (p: Project, key: StepKey, status: StepStatus, summary: string): Project =>
  ({ ...p, steps: p.steps.map(s => (s.key === key ? { key, status, summary } : s)) });

function step(p: Project, key: StepKey, status: StepStatus, summary: string): Project {
  listeners.forEach(l => l.onStep?.({ projectId: p.id, key, status, summary }));
  return setStep(p, key, status, summary);
}

/** A pretend import: the same labels the server uses, while the mock video is really being made. */
async function runImport(project: Project, job: Job, workflow?: Workflow): Promise<void> {
  const labels = ['Making a light copy', 'Drawing the sound', 'Listening to the speech', 'Finding fillers and retakes'];
  tell({ ...job, state: 'running', label: labels[0]! });
  await mockMediaReady(f => tell({ ...job, state: 'running', label: labels[0]!, progress: f * 0.55 }));
  for (let i = 1; i < labels.length; i++) {
    tell({ ...job, state: 'running', label: labels[i]!, progress: 0.55 + i * 0.12 });
    await wait(260);
  }
  put(workflow ? { ...project, status: 'editing-itself' } : project);
  tell({ ...job, state: 'done', progress: 1, label: 'Ready' });
  if (workflow) await runWorkflow(project.id, workflow);
}

const STEP_MS = 320;

/** What each step of a workflow does to the sample, with the shared rules, and the few words it leaves on the rail. */
function doStep(p: Project, key: StepKey, c: Record<string, string | number | boolean>): { project: Project; status: StepStatus; summary: string } {
  const done = (project: Project, summary: string, status: StepStatus = 'done') => ({ project, status, summary });
  switch (key) {
    case 'cut': {
      let next = p;
      if (c.fillers) next = removeFillers(next, 'workflow').project;
      if (c.silences) next = shortenSilences(next, Number(c.silenceOver) || 1, 0.35, 'workflow').project;
      if (c.retakes) next = keepBestTakes(next, 'workflow');
      next = reflowCaptions(next);
      return done(next, `${removedShort(Math.round(projectDurations(next).removed))} removed`);
    }
    case 'voice': return done({ ...p, voice: { clean: true } }, 'Cleaned');
    case 'colour': {
      const lookId = typeof c.look === 'string' && findLook(c.look, library.looks) ? c.look : 'none';
      return done({ ...p, look: { ...p.look, correct: !!c.correct, lookId } }, findLook(lookId, library.looks)?.name ?? 'Corrected');
    }
    case 'graphics': {
      const kinds = (['intro', 'title', 'logo'] as const).filter(k => c[k]);
      return done(kinds.reduce((doc, kind) => setGraphicOn(doc, kind, true), p), `${kinds.length} added`);
    }
    case 'captions': {
      const style = (c.style as CaptionStyleId) in CAPTION_STYLE_NAMES ? (c.style as CaptionStyleId) : 'clean-line';
      const next = reflowCaptions({ ...p, captions: { ...p.captions, on: true, style, language: c.language === 'source' ? 'source' : 'en' } });
      // Speech that mixes two languages is worth a person's look.
      const mixed = new Set(p.transcript?.words.map(w => w.lang).filter(Boolean)).size > 1;
      return done(next, mixed ? 'Worth a look' : CAPTION_STYLE_NAMES[style], mixed ? 'review' : 'done');
    }
    case 'music': {
      // Music by style needs a music service, and none is connected here. Sound effects are made in the editor.
      const { project, count } = c.sfx ? sfxWhereItFits(p) : { project: p, count: 0 };
      return count ? done(project, `${count} sound effect${count === 1 ? '' : 's'}`) : done(p, 'No music yet', 'waiting');
    }
    case 'export': {
      const aspect = typeof c.aspect === 'string' ? c.aspect : 'source';
      const height = Number(c.height) || 1080;
      const shape = exportShape({ ...p, export: { ...p.export, aspect } });
      const at = now();
      return done({ ...p, export: { ...p.export, aspect, height, file: MOCK_FILES.proxy, renderedAt: at, files: { ...p.export.files, [shape]: { file: MOCK_FILES.proxy, renderedAt: at, height } } } }, `${sizeName(height)} ready`);
    }
    case 'approval':
      return done({ ...p, approval: { approver: typeof c.approver === 'string' ? c.approver : '', via: typeof c.via === 'string' ? c.via : 'editor', state: 'not-sent' } }, 'Needs you', 'needs-you');
    case 'schedule': {
      const next = { ...p, schedule: { ...p.schedule, ...scheduleFromChoice(c), state: 'none' as const } };
      return done(next, next.schedule.channel || 'Nowhere yet', 'waiting');
    }
    case 'repurpose': return done(p, '', 'waiting');
  }
}

/** A pretend workflow run: one step after another, each told to the screens as it starts and as it ends. */
async function runWorkflow(id: string, saved: Workflow): Promise<void> {
  const workflow = normalizeWorkflow(saved);
  change(id, p => ({ ...p, status: 'editing-itself', steps: STEP_KEYS.map(key => ({ key, status: stepOf(workflow, key)?.on ? 'waiting' : 'off', summary: '' })) }));
  for (const key of STEP_KEYS) {
    const choice = stepOf(workflow, key);
    if (!choice?.on) continue;
    // The steps after Export wait for a person; they are set up, not run.
    const quick = key === 'approval' || key === 'schedule' || key === 'repurpose';
    if (!quick) {
      if (!read().some(p => p.id === id)) return;
      change(id, p => step(p, key, 'working', ''));
      await wait(key === 'export' ? STEP_MS * 2 : STEP_MS);
    }
    if (!read().some(p => p.id === id)) return;
    change(id, p => { const r = doStep(p, key, choice.choice); return step(r.project, key, r.status, r.summary); });
  }
  change(id, p => ({ ...p, status: 'needs-you' }));
}

function create(title?: string, workflowId?: string, run = false): Created {
  const id = newId('p');
  const workflow = run ? library.workflows.find(w => w.id === workflowId) : undefined;
  const project = workflow ? rawSample(id, title, workflowId) : sampleProject(id, title, workflowId);
  const job: Job = { id: newId('job'), projectId: id, kind: 'import', state: 'queued', progress: 0, label: 'Waiting to start' };
  put({ ...project, status: 'importing' });
  void runImport(project, job, workflow);
  return { project: { ...project, status: 'importing' }, job };
}

function summary(p: Project): ProjectSummary {
  return {
    id: p.id, title: p.title, status: p.status, duration: projectDurations(p).out, updatedAt: p.updatedAt, thumb: p.media ? MOCK_FILES.poster : null, steps: p.steps,
    workflowId: p.workflowId, parentId: p.parentId, channel: p.channel, postAt: p.schedule.state === 'none' ? null : p.schedule.state === 'posted' ? lastPosted(p) : p.schedule.at ?? null,
  };
}

/** Like the server: "as recorded" keeps the recording's own frame and is filed under the nearest shape. */
const shapeAsked = (p: Project, aspect: string | undefined): string => (!aspect || aspect === 'source' ? exportShape(p) : aspect);

async function runExport(id: string, job: Job, aspect: string | undefined, height: number | undefined): Promise<void> {
  for (let i = 1; i <= 10; i++) {
    await wait(140);
    tell({ ...job, state: 'running', label: 'Making the video', progress: i / 10 });
  }
  if (read().some(x => x.id === id)) {
    change(id, p => {
      const shape = shapeAsked(p, aspect);
      const file = { file: MOCK_FILES.proxy, renderedAt: now(), height: height ?? p.export.height };
      return setStep({ ...p, export: { ...p.export, file: file.file, renderedAt: file.renderedAt, files: { ...p.export.files, [shape]: file } } }, 'export', 'done', `${sizeName(file.height)} ready`);
    });
  }
  tell({ ...job, state: 'done', progress: 1, label: 'Ready' });
}

function find(id: string): Project {
  const p = read().find(x => x.id === id);
  if (!p) throw new Error(`No project ${id}`);
  return p;
}

// ---------- the yes, and the posts ----------

/** The schedule's own state and the project's, from its posts. */
function settle(p: Project): Project {
  const posts = p.schedule.posts ?? [];
  if (p.approval.state !== 'approved') return p;
  if (!posts.length) return setStep({ ...p, status: 'needs-you', schedule: { ...p.schedule, state: 'none', at: undefined } }, 'schedule', 'needs-you', 'Nowhere yet');
  const state = posts.some(x => x.state === 'failed') ? 'failed' : posts.every(x => x.state === 'posted') ? 'posted' : 'scheduled';
  const status = state === 'failed' ? 'needs-you' : state;
  const words = state === 'failed' ? 'Did not post' : state === 'posted' ? 'Posted' : 'Scheduled';
  return setStep({ ...p, status, schedule: { ...p.schedule, state } }, 'schedule', state === 'failed' ? 'failed' : 'done', words);
}

/** One post per chosen channel, at the time the schedule asks for. Posts that already went out, or failed, stay as they are. */
function plan(p: Project): Project {
  const at = (p.schedule.state !== 'none' && p.schedule.when !== 'weekly' && p.schedule.at && new Date(p.schedule.at) <= new Date() ? p.schedule.at : undefined) ?? plannedTime(p.schedule, new Date())?.toISOString() ?? now();
  const had = p.schedule.posts ?? [];
  const posts: SchedulePost[] = scheduleChannels(p.schedule).map(channel => {
    const old = had.find(x => x.channel === channel);
    return old && old.state !== 'scheduled' ? old : { channel, state: 'scheduled', at };
  });
  return settle({ ...p, schedule: { ...p.schedule, at, posts } });
}

function approvalView(p: Project): ApprovalView {
  const shape = exportShape(p);
  return {
    projectId: p.id, title: p.title, approver: p.approval.approver, state: p.approval.state,
    video: p.export.files?.[shape]?.file ?? p.export.file ?? null, poster: p.media ? MOCK_FILES.poster : null, aspect: shape,
    duration: projectDurations(p).out, done: whatWasDone(p, { looks: library.looks }), posts: postPlan(p, new Date()).map(x => ({ ...x, connected: connected().includes(connectionFor(x.channel)) })), notes: p.approval.notes ?? [],
  };
}

function asked(id: string, token: string): Project {
  const p = read().find(x => x.id === id);
  if (!p || !p.approval.token || p.approval.token !== token || p.approval.state === 'not-sent') throw new GoneError();
  return p;
}

const token = () => (crypto.randomUUID?.() ?? `${Math.random()}${Math.random()}`).replace(/[^a-z0-9]/gi, '').slice(0, 20);

const api: Api = {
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
      return create(opts.title ?? file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), opts.workflowId, true);
    })();
    return { done, cancel: () => { stopped = true; } };
  },

  createSample: async () => create(),

  async getProject(id) {
    const p = find(id);
    if (p.status !== 'importing') await mockMediaReady();
    return p;
  },

  async saveProject(project, base) {
    await wait(120);
    const stored = read().find(p => p.id === project.id);
    if (stored && ((base && base !== stored.updatedAt) || stored.updatedAt > project.updatedAt)) throw new ConflictError();
    // Like the server: the parts it writes itself are never taken from a save.
    let next = stored ? withServerParts(project, stored) : project;
    // A new channel, day or time on an approved video plans its posts again.
    if (stored && next.approval.state === 'approved' && JSON.stringify(scheduleFromDoc(stored)) !== JSON.stringify(scheduleFromDoc(next))) next = plan(next);
    const list = read();
    const at = list.findIndex(p => p.id === next.id);
    if (at >= 0) list[at] = next; else list.unshift(next);
    write(list);
    listeners.forEach(l => l.onProject({ id: next.id }));
  },

  async deleteProject(id) { write(read().filter(p => p.id !== id)); },

  async transcribe(id) {
    const job: Job = { id: newId('job'), projectId: id, kind: 'transcribe', state: 'done', progress: 1, label: 'Ready' };
    tell(job);
    return { job };
  },

  async exportProject(id, opts) {
    const job: Job = { id: newId('job'), projectId: id, kind: 'export', state: 'queued', progress: 0, label: 'Waiting to start', aspect: shapeAsked(find(id), opts?.aspect) };
    tell(job);
    void runExport(id, job, opts?.aspect, opts?.height);
    return { job };
  },

  async sendForApproval(id, body) {
    await wait(150);
    const p = find(id);
    if (!(p.export.files?.[exportShape(p)] ?? p.export.file)) throw new Error('There is no finished video to send');
    return change(id, doc => setStep({
      ...doc, status: 'needs-you',
      approval: (() => {
        const key = token(), via = body.via;
        const link = `${location.origin}${location.pathname}${location.search}#/approve/${id}/${key}`;
        // Like the server: the document says whether the request really reached the place it was sent to.
        const reached = via !== 'editor' && connected().includes(via);
        const place = via === 'email' ? 'Email' : 'Slack';
        const delivery = { sent: reached, via, link, ...(via === 'editor' || reached ? {} : { note: `${place} is not connected, so the request was not sent there. Copy the link and pass it on.` }) };
        return { approver: body.approver.trim(), via, state: 'sent' as const, token: key, sentAt: now(), at: now(), delivery };
      })(),
    }, 'approval', 'working', 'Sent'));
  },

  async cancelApproval(id) {
    await wait(100);
    return change(id, doc => setStep(setStep({
      ...doc, status: 'needs-you',
      approval: { approver: doc.approval.approver, via: doc.approval.via, state: 'not-sent', at: now() },
      schedule: { ...doc.schedule, state: 'none', at: undefined, posts: undefined },
    }, 'approval', 'needs-you', 'Needs you'), 'schedule', 'waiting', doc.schedule.channel));
  },

  async getApproval(id, tok) {
    await mockMediaReady();
    return approvalView(asked(id, tok));
  },

  async approve(id, tok) {
    await wait(200);
    if (asked(id, tok).approval.state !== 'sent') return approvalView(asked(id, tok));
    return approvalView(change(id, doc => plan(setStep({ ...doc, approval: { ...doc.approval, state: 'approved', at: now(), notes: undefined } }, 'approval', 'done', 'Approved'))));
  },

  async askForChanges(id, tok, notes) {
    await wait(200);
    if (asked(id, tok).approval.state !== 'sent') return approvalView(asked(id, tok));
    const kept = notes.filter(n => n.text.trim()).map(n => ({ id: newId('note'), text: n.text.trim(), tOut: n.tOut }));
    return approvalView(change(id, doc => setStep({ ...doc, status: 'needs-you', approval: { ...doc.approval, state: 'changes-asked', at: now(), notes: kept } }, 'approval', 'needs-you', 'Changes asked')));
  },

  getConnections: async () => ({ connections: ['LinkedIn', 'Instagram', 'YouTube', 'slack', 'email'].map(id => ({ id, connected: connected().includes(id) })) }),

  async retryPost(id, channel) {
    await wait(150);
    return change(id, doc => settle({ ...doc, schedule: { ...doc.schedule, posts: doc.schedule.posts?.map(x => (x.channel === channel ? { channel, state: 'scheduled' as const, at: x.at ?? now() } : x)) } }));
  },

  async markPosted(id, channel) {
    await wait(150);
    return change(id, doc => settle({ ...doc, schedule: { ...doc.schedule, posts: doc.schedule.posts?.map(x => (x.channel === channel ? { channel, state: 'posted' as const, at: now() } : x)) } }));
  },

  async repurpose(id, body) {
    await wait(150);
    const from = find(id);
    const workflow = library.workflows.find(w => w.id === body.workflowId);
    if (!workflow) throw new Error(`No workflow ${body.workflowId}`);
    const newIdValue = newId('p');
    const project: Project = { ...rawSample(newIdValue, from.title, workflow.id), media: from.media, speaker: from.speaker, parentId: versionRoot(from), channel: body.channel, status: 'editing-itself' };
    put(project);
    change(id, doc => {
      const made = read().filter(x => versionRoot(x) === versionRoot(doc) && x.id !== versionRoot(doc)).length;
      return setStep(doc, 'repurpose', 'done', `${made} version${made === 1 ? '' : 's'}`);
    });
    void runWorkflow(project.id, workflow);
    return { project };
  },

  async getJob(id) {
    const job = jobs.get(id);
    if (!job) throw new Error(`No job ${id}`);
    return job;
  },

  // Like the server, the mock counts how many videos use each workflow.
  getLibrary: async () => ({ ...library, workflows: library.workflows.map(w => ({ ...w, usedOn: read().filter(p => p.workflowId === w.id).length })) }),
  saveLibrary: async next => { library = next; localStorage.setItem(LIBRARY, JSON.stringify(next)); },

  // Mock mode keeps picked tracks in the browser (audioStore), so these two are never reached.
  uploadAudio: async () => { throw new Error('Mock mode keeps music in the browser'); },
  deleteAudio: async () => {},
  events(handlers) {
    listeners.add(handlers);
    return () => { listeners.delete(handlers); };
  },

  mediaUrl: mockMediaUrl,
};

/** For the checks: while "offline" is set, every request fails the way a server that is not running does. */
const OFFLINE = 'bmv:mock:offline';
export const mockApi: Api = new Proxy(api, {
  get(target, key: keyof Api) {
    const real = target[key];
    if (key === 'events' || key === 'mediaUrl' || localStorage.getItem(OFFLINE) !== '1') return real;
    if (key === 'upload') return () => ({ done: Promise.reject(new Error('The mock is offline')), cancel: () => {} });
    return () => Promise.reject(new Error('The mock is offline'));
  },
});

const scheduleFromDoc = (p: Project) => [scheduleChannels(p.schedule), p.schedule.when, p.schedule.day, p.schedule.time];

/**
 * For the checks only. Nothing in the app calls these: they stand in for the clock reaching a post's time,
 * for a channel being connected, and for a channel refusing a video, none of which mock mode can do by itself.
 */
const hooks = {
  /** Pretends one place is connected (or not). */
  connect(id: string, on = true): void {
    localStorage.setItem(CONNECTED, JSON.stringify(on ? [...new Set([...connected(), id])] : connected().filter(x => x !== id)));
  },
  /** The time came: every scheduled post whose channel is connected goes out; the others keep waiting. */
  due(id: string): void {
    change(id, doc => settle({ ...doc, schedule: { ...doc.schedule, posts: doc.schedule.posts?.map(x => (x.state === 'scheduled' && connected().includes(connectionFor(x.channel)) ? { channel: x.channel, state: 'posted' as const, at: now() } : x)) } }));
  },
  /** A post did not go out. */
  fail(id: string, channel: string, error: string, fix: SchedulePost['fix'] = 'retry'): void {
    change(id, doc => settle({ ...doc, schedule: { ...doc.schedule, posts: doc.schedule.posts?.map(x => (x.channel === channel ? { ...x, state: 'failed' as const, error, fix } : x)) } }));
  },
  /** The editor stops answering (or answers again). */
  offline(on: boolean): void { if (on) localStorage.setItem(OFFLINE, '1'); else localStorage.removeItem(OFFLINE); },
  /** The words a draft would have, for comparing with the screen. */
  draft: (id: string) => draftPostText(find(id)),
};
(window as unknown as { __bmvMock: typeof hooks }).__bmvMock = hooks;
