import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CAPTION_STYLE_NAMES, CORRECTION_LIMITS, STEP_KEYS, clock, exportShape, exportSizeAllowed, findLook, keepBestTakes, makeCaptionLines,
  normalizeWorkflow, projectDurations, removeFillers, scheduleFromChoice, setGraphicOn, setMusic, sfxWhereItFits, shortenSilences, sizeName,
  stepOf, updateAudio, musicClip,
  type CaptionStyleId, type Correction, type GraphicKind, type Job, type Project, type StepKey, type StepStatus, type Workflow, type WorkflowStep,
} from '@bmv/shared';
import { publish } from '../bus';
import { config } from '../config';
import { NotFoundError, PlainError, plain } from '../errors';
import { measureProject } from '../export/look';
import { renderExport } from '../jobs/exportJob';
import { enqueue, type Report } from '../jobs/queue';
import { ffprobe } from '../media/ffmpeg';
import { probeSource } from '../media/probe';
import { readLibrary, type Library } from '../store/library';
import { readProject, setStep, updateProject } from '../store/projects';

/**
 * A workflow edits a video by itself: its steps run in order, each one a shared editing rule applied to the document
 * (never a rule written again here), each told to the screens as it starts and as it ends (`event: step`, and the
 * same words in `project.steps`). It stops at Approval, which is a person's.
 *
 * A step the run is unsure about ends as `review`, with the reason in its few words. The rules are simple on purpose:
 */
export const REVIEW = {
  /** Cut took out more than this share of the video. */
  cutShare: 0.4,
  /** The best take and the next best scored within this of each other. */
  takeGap: 0.08,
  /** The speech engine's own confidence, averaged, was below this. */
  confidence: 0.6,
  /** Fewer words than this, or fewer than `wordsPerMinute` in a video longer than `overSeconds`. */
  fewWords: 5, wordsPerMinute: 20, overSeconds: 20,
} as const;

type Choice = WorkflowStep['choice'];
interface Outcome { project: Project; status: StepStatus; summary: string }

const short = (seconds: number): string => (seconds < 120 ? `${seconds}s` : clock(seconds));
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const reflow = (p: Project): Project => (p.transcript?.words.length ? { ...p, captions: { ...p.captions, lines: makeCaptionLines(p) } } : p);

/** Why Cut is worth a person's look, or null. */
export function cutDoubt(before: Project, after: Project, c: Choice): string | null {
  const words = before.transcript?.words ?? [];
  const { source, removed } = projectDurations(after);
  if (source > 0 && removed / source > REVIEW.cutShare) return `over ${Math.round(REVIEW.cutShare * 100)}% of the video`;
  if (c.retakes && before.takeGroups.some(g => { const s = g.takes.map(t => t.score).sort((a, b) => b - a); return s.length > 1 && s[0]! - s[1]! < REVIEW.takeGap; })) return 'two takes were close';
  const sure = words.map(w => w.confidence).filter((x): x is number => typeof x === 'number');
  if (sure.length && sure.reduce((a, b) => a + b, 0) / sure.length < REVIEW.confidence) return 'the speech was hard to hear';
  if (words.length < REVIEW.fewWords || (source > REVIEW.overSeconds && words.length / (source / 60) < REVIEW.wordsPerMinute)) return 'very few words found';
  return null;
}

/** True when a measured correction sits on one of its safety limits: the footage wanted more than is safe to give. */
export function correctionAtLimit(c: Correction): boolean {
  const at = (n: number, edge: number) => Math.abs(n - edge) < 0.0015;
  const L = CORRECTION_LIMITS;
  return at(c.black, L.black[1]) || at(c.white, L.white[0]) || at(c.gamma, L.gamma[0]) || at(c.gamma, L.gamma[1])
    || [c.rGain, c.gGain, c.bGain].some(g => at(g, L.gain[0]) || at(g, L.gain[1]));
}

/** The team's own track for a workflow, when it is a sound file in the media folder. */
async function ownTrack(c: Choice): Promise<{ name: string; file: string; duration: number } | null> {
  const file = typeof c.track === 'string' ? c.track : '';
  if (!file || /^[a-z]+:/i.test(file)) return null;
  const full = path.resolve(config.mediaDir, file);
  if (!full.startsWith(config.mediaDir + path.sep) || !(await fs.stat(full).catch(() => null))) return null;
  const duration = Number(await ffprobe(['-show_entries', 'format=duration', '-of', 'csv=p=0', full]).catch(() => '0'));
  if (!(duration > 0)) return null;
  return { name: typeof c.trackName === 'string' && c.trackName.trim() ? c.trackName.trim() : 'Your track', file, duration };
}

/** One step of a workflow, done to the stored video. Throws plain words when it cannot be done. */
async function doStep(id: string, key: StepKey, c: Choice, library: Library, report: Report): Promise<Outcome> {
  const p = await readProject(id);
  const media = p.media;
  if (!media) throw new PlainError('This video has not finished coming in yet.');
  const done = (project: Project, summary: string, status: StepStatus = 'done'): Outcome => ({ project, status, summary });
  switch (key) {
    case 'cut': {
      if (!p.transcript?.words.length) return done(p, 'No speech found, nothing cut', 'review');
      let next = p;
      if (c.fillers) next = removeFillers(next, 'workflow').project;
      if (c.silences) next = shortenSilences(next, Number(c.silenceOver) || 1, 0.35, 'workflow').project;
      if (c.retakes) next = keepBestTakes(next, 'workflow');
      next = reflow(next);
      const doubt = cutDoubt(p, next, c);
      const removed = `${short(Math.round(projectDurations(next).removed))} removed`;
      return done(next, doubt ? `${removed}, ${doubt}` : removed, doubt ? 'review' : 'done');
    }
    case 'voice':
      return media.hasAudio ? done({ ...p, voice: { ...p.voice, clean: true } }, 'Cleaned') : done(p, 'No sound to clean');
    case 'colour': {
      const asked = typeof c.look === 'string' && c.look !== 'none' ? c.look : null;
      const look = asked ? findLook(asked, library.looks ?? []) : null;
      if (asked && !look) throw new PlainError('The look this workflow used is no longer saved. Pick another look.');
      let correction = p.look.correction;
      if (c.correct) {
        const { matrix } = await probeSource(path.join(config.mediaDir, media.file));
        correction = (await measureProject(p, matrix)) ?? undefined;
        if (!correction) throw new PlainError('The colour of this video could not be measured.');
      }
      const next: Project = { ...p, look: { ...p.look, correct: !!c.correct, lookId: look?.id ?? 'none', strength: 1, warmth: 0, contrast: 0, saturation: 0, ...(correction ? { correction } : {}) } };
      const name = look?.name ?? (c.correct ? 'Corrected' : 'As recorded');
      const strong = !!c.correct && !!correction && correctionAtLimit(correction);
      return done(next, strong ? `${name}, strong correction` : name, strong ? 'review' : 'done');
    }
    case 'graphics': {
      const kinds = (['intro', 'title', 'logo'] as GraphicKind[]).filter(k => c[k]);
      return done(kinds.reduce((doc, kind) => setGraphicOn(doc, kind, true), p), kinds.length ? `${kinds.length} added` : 'None');
    }
    case 'captions': {
      const style: CaptionStyleId = (c.style as CaptionStyleId) in CAPTION_STYLE_NAMES ? (c.style as CaptionStyleId) : 'clean-line';
      // Captions in another language need a translating speech engine, and none is connected: the words stay as spoken.
      const translated = c.language === 'hi';
      const next = reflow({ ...p, captions: { ...p.captions, on: true, style, language: c.language === 'en' ? 'en' : 'source' } });
      if (!p.transcript?.words.length) return done(next, 'No speech to caption', 'review');
      if (translated) return done(next, 'As spoken: Hindi needs a speech key', 'review');
      const mixed = new Set(p.transcript.words.map(w => w.lang).filter(Boolean)).size > 1;
      return done(next, mixed ? 'Two languages, worth a look' : CAPTION_STYLE_NAMES[style], mixed ? 'review' : 'done');
    }
    case 'music': {
      let next = p;
      const said: string[] = [];
      let unsure = false;
      const kind = c.style === 'own' ? 'own' : !c.style || c.style === 'none' ? 'none' : 'style';
      if (kind === 'own') {
        const track = await ownTrack(c);
        if (track) {
          next = setMusic(next, track);
          const clip = musicClip(next);
          if (clip) next = updateAudio(next, clip.id, { duck: !!c.duck, ...(track.duration < projectDurations(next).out ? { loop: true } : {}) });
          said.push(track.name);
        } else { said.push('Your track is not on this server'); unsure = true; }
      }
      if (c.sfx) {
        const { project, count } = sfxWhereItFits(next);
        next = project;
        if (count) said.push(plural(count, 'sound effect'));
      }
      // Music by style comes from a music service, and none is connected: the step says so and stays undone.
      if (!said.length) return done(p, kind === 'style' ? 'No music yet' : 'Nothing to add', kind === 'style' ? 'waiting' : 'done');
      return done(next, said.join(', '), unsure ? 'review' : 'done');
    }
    case 'export': {
      const aspect = typeof c.aspect === 'string' ? c.aspect : 'source';
      let height = Number(c.height) || 1080, smaller = false;
      const shape = exportShape({ media, export: { ...p.export, aspect } });
      if (!exportSizeAllowed(media, shape, height)) { height = 1080; smaller = true; }
      await updateProject(id, doc => ({ ...doc, export: { ...doc.export, aspect, height } }));
      const made = await renderExport(id, report);
      const now = await readProject(id);
      const notes = [smaller && 'too small for 4K', made.leftOut.length && 'music left out'].filter((x): x is string => !!x);
      return done(now, [`${sizeName(made.height)} ready`, ...notes].join(', '), notes.length ? 'review' : 'done');
    }
    case 'approval':
      return done({ ...p, approval: { approver: typeof c.approver === 'string' ? c.approver.trim() : '', via: typeof c.via === 'string' ? c.via : 'editor', state: 'not-sent' } }, 'Needs you', 'needs-you');
    case 'schedule': {
      const next: Project = { ...p, schedule: { ...p.schedule, ...scheduleFromChoice(c), state: 'none', at: undefined, posts: undefined } };
      return done(next, next.schedule.channel || 'Nowhere yet', 'waiting');
    }
    case 'repurpose':
      return done(p, '', 'waiting');
  }
}

/** The parts of the document each step writes. Export writes its own (the file, through `renderExport`). */
const OWNS: Record<StepKey, (keyof Project)[]> = {
  cut: ['cuts', 'takeGroups', 'captions'], voice: ['voice'], colour: ['look'], graphics: ['graphics'], captions: ['captions'], music: ['audio'],
  export: [], approval: ['approval'], schedule: ['schedule'], repurpose: [],
};

/** Steps a person does; the run sets them up and does not "work" on them. */
const SET_UP_ONLY: ReadonlySet<StepKey> = new Set(['approval', 'schedule', 'repurpose']);

/** A video's steps as its workflow is about to start on it: waiting where the workflow has the step on, off where it has not. */
export function stepsAtStart(saved: Workflow): Project['steps'] {
  const workflow = normalizeWorkflow(saved);
  return STEP_KEYS.map(key => ({ key, status: stepOf(workflow, key)?.on ? 'waiting' : 'off', summary: '' }));
}

async function tell(id: string, key: StepKey, status: StepStatus, summary: string, change: (p: Project) => Project = p => p): Promise<void> {
  await updateProject(id, p => setStep(change(p), key, status, summary));
  publish({ event: 'step', data: { projectId: id, key, status, summary } });
}

/**
 * Runs the video's workflow from its first step to Approval. `only` runs those steps alone and leaves the others as they are.
 * A step that fails says why in plain words and the run stops there: the video stays openable and the earlier steps stay done.
 */
export async function runWorkflow(id: string, report: Report = () => {}, only?: StepKey[]): Promise<void> {
  const [first, library] = await Promise.all([readProject(id), readLibrary()]);
  const saved = library.workflows.find(w => w.id === first.workflowId);
  if (!saved) throw new PlainError('The workflow this video was added with is not saved any more. Open the video to edit it by hand.');
  const workflow: Workflow = normalizeWorkflow(saved);
  const keys = STEP_KEYS.filter(key => !only || only.includes(key));
  try {
    await updateProject(id, p => ({
      ...p, status: 'editing-itself',
      steps: stepsAtStart(workflow).map(fresh => (only && !only.includes(fresh.key) ? p.steps.find(s => s.key === fresh.key) ?? fresh : fresh)),
    }));
    const on = keys.filter(key => stepOf(workflow, key)?.on);
    for (const [i, key] of on.entries()) {
      const choice = stepOf(workflow, key)!.choice;
      const part: Report = (f, label) => report((i + Math.min(1, Math.max(0, f))) / on.length, label);
      if (!SET_UP_ONLY.has(key)) await tell(id, key, 'working', '');
      report(i / on.length, `Step ${i + 1} of ${on.length}`);
      let outcome: Outcome;
      try {
        outcome = await doStep(id, key, choice, library, part);
      } catch (err) {
        if (err instanceof NotFoundError) throw err;
        if (!(err instanceof PlainError) || err.cause) console.error(`[workflow ${id} ${key}]`, err);
        await tell(id, key, 'failed', plain(err, 'This step could not be done. Open the video to do it by hand.'));
        break;
      }
      // Only the part this step owns is laid over the stored document, which may have moved on while the step ran.
      const { project: made } = outcome;
      await tell(id, key, outcome.status, outcome.summary, p => ({ ...p, ...Object.fromEntries(OWNS[key].map(field => [field, made[field]])) }));
    }
    await updateProject(id, p => ({ ...p, status: 'needs-you' }));
  } catch (err) {
    // The video was deleted while it was editing itself: there is nothing left to say.
    if (err instanceof NotFoundError) return;
    await updateProject(id, p => ({ ...p, status: 'needs-you' })).catch(() => undefined);
    throw err;
  }
}

/** Puts the video's workflow in the line of jobs. It runs after whatever is already there. */
export function startWorkflow(projectId: string, only?: StepKey[]): Job {
  return enqueue(projectId, 'workflow', 'Waiting its turn', report => runWorkflow(projectId, report, only));
}
