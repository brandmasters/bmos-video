/**
 * Workflows: what each step's choices are, how a workflow reads in plain words, and what makes one unfit to save.
 * The builder shows these; the server reads the same rules when it runs a workflow.
 *
 * A step's `choice` is a flat record:
 *   cut        fillers, silences, retakes: boolean · silenceOver: seconds
 *   voice      clean: 'light' | 'studio'
 *   colour     correct: boolean · look: look id, or 'none'
 *   graphics   intro, title, logo: boolean
 *   captions   style: caption style id · language: 'en' | 'hi' | 'source'
 *   music      style: a style name, 'own' or 'none' · duck, sfx: boolean · track, trackName: the team's own track
 *   export     aspect: '16:9' | '1:1' | '9:16' | 'source' · height: 720 | 1080 | 2160
 *   approval   approver: a name · via: 'editor' | 'slack' | 'email'
 *   schedule   channel: a name · when: 'approved' | 'weekly' · day: 'mon'..'sun' · time: 'HH:MM'
 *   repurpose  targets: channel names joined by '|' · 'use:<channel>': the workflow id that makes that version
 */
import { BUILT_IN_LOOKS, defaultWorkflows } from './defaults';
import { newId } from './edit';
import type { CaptionStyleId, SavedLook, StepKey, Workflow, WorkflowStep } from './model';
import { STEP_KEYS } from './model';

type Choice = WorkflowStep['choice'];

export const CAPTION_STYLE_NAMES: Record<CaptionStyleId, string> = { 'clean-line': 'Clean line', 'word-by-word': 'Word by word', 'bold-pop': 'Bold pop' };
export const CAPTION_LANGUAGES: { id: string; name: string; needsKey?: 'speech' }[] = [
  { id: 'en', name: 'English' }, { id: 'hi', name: 'Hindi', needsKey: 'speech' }, { id: 'source', name: 'As spoken' },
];
export const VOICE_LEVELS: { id: string; name: string }[] = [{ id: 'light', name: 'Light clean' }, { id: 'studio', name: 'Studio clean' }];
/** Music by style comes from a music service, so each of these needs its key. */
export const MUSIC_STYLES: string[] = ['Warm, light', 'Upbeat', 'Calm piano'];
export const SILENCE_LENGTHS: number[] = [0.5, 1, 1.5, 2, 3];
export const EXPORT_SHAPES: { id: string; name: string }[] = [
  { id: '16:9', name: 'Wide 16:9' }, { id: '1:1', name: 'Square 1:1' }, { id: '9:16', name: 'Tall 9:16' }, { id: 'source', name: 'As recorded' },
];
export const EXPORT_SIZES: { id: number; name: string }[] = [{ id: 720, name: '720p' }, { id: 1080, name: '1080p' }, { id: 2160, name: '4K' }];
export const APPROVAL_PLACES: { id: string; name: string; needsKey?: 'slack' | 'email' }[] = [
  { id: 'editor', name: 'In the editor' }, { id: 'slack', name: 'Slack', needsKey: 'slack' }, { id: 'email', name: 'Email', needsKey: 'email' },
];
export const POST_CHANNELS: string[] = ['LinkedIn', 'Instagram', 'YouTube'];
export const WEEK_DAYS: { id: string; name: string }[] = [
  { id: 'mon', name: 'Monday' }, { id: 'tue', name: 'Tuesday' }, { id: 'wed', name: 'Wednesday' }, { id: 'thu', name: 'Thursday' },
  { id: 'fri', name: 'Friday' }, { id: 'sat', name: 'Saturday' }, { id: 'sun', name: 'Sunday' },
];
export const REPURPOSE_CHANNELS: string[] = ['Reels 9:16', 'YouTube Shorts', 'LinkedIn', 'YouTube'];

/** Which outside services are connected. Without one, the choices that need it still read well, and a note says what happens meanwhile. */
export interface WorkflowKeys { music?: boolean; speech?: boolean; slack?: boolean; email?: boolean; posting?: boolean }

/** What the sentences and the checks need to know about the rest of the library. */
export interface WorkflowContext {
  /** Saved looks (the built-in ones are always known). */
  looks?: SavedLook[];
  /** Every workflow in the library, to name the ones Repurpose points at. */
  workflows?: Workflow[];
  keys?: WorkflowKeys;
}

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/** "a", "a and b", "a, b and c". */
export const listWords = (parts: string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const named = <T extends { id: string | number; name: string }>(list: T[], id: unknown): T | undefined => list.find(x => x.id === id);

export const stepOf = (w: Workflow, key: StepKey): WorkflowStep | undefined => w.steps.find(s => s.key === key);
export const repurposeTargets = (c: Choice): string[] => str(c.targets).split('|').map(s => s.trim()).filter(Boolean);
export const repurposeUses = (c: Choice, target: string): string => str(c[`use:${target}`]);

export function lookName(id: unknown, looks: SavedLook[] = []): string | null {
  return [...BUILT_IN_LOOKS, ...looks].find(l => l.id === id)?.name ?? null;
}

/** "1 second", "half a second", "1.5 seconds". */
export function secondsWords(n: number): string {
  if (n === 0.5) return 'half a second';
  return `${n} second${n === 1 ? '' : 's'}`;
}

/** "09:00" → "9:00". */
export function timeWords(time: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  return m ? `${Number(m[1])}:${m[2]}` : '9:00';
}

const musicKind = (c: Choice): 'none' | 'own' | 'style' => (c.style === 'none' || !c.style ? 'none' : c.style === 'own' ? 'own' : 'style');

/** One step of a workflow as one or two plain sentences. Reads naturally for every combination of choices. */
export function workflowSentence(step: WorkflowStep, ctx: WorkflowContext = {}): string {
  const c = step.choice;
  switch (step.key) {
    case 'cut': {
      const kinds = [c.fillers && 'filler words', c.silences && `silences over ${secondsWords(Number(c.silenceOver) || 1)}`, c.retakes && 'retakes, keeping the best take'].filter((x): x is string => !!x);
      return kinds.length ? `Cut ${listWords(kinds)}.` : 'Cut nothing.';
    }
    case 'voice': return `Give the voice a ${lower(named(VOICE_LEVELS, c.clean)?.name ?? 'Light clean')}.`;
    case 'colour': {
      const look = c.look && c.look !== 'none' ? lookName(c.look, ctx.looks) ?? 'a look' : null;
      if (c.correct && look) return `Correct the colour, then apply ${look}.`;
      if (look) return `Apply ${look}.`;
      return c.correct ? 'Correct the colour.' : 'Leave the colour as recorded.';
    }
    case 'graphics': {
      const kinds = [c.intro && 'brand intro', c.title && 'name titles', c.logo && 'logo in the corner'].filter((x): x is string => !!x);
      return kinds.length ? `Add ${listWords(kinds)}.` : 'Add no graphics.';
    }
    case 'captions': {
      const language = c.language === 'source' ? 'the words as spoken' : named(CAPTION_LANGUAGES, c.language)?.name ?? 'English';
      return `Caption it in ${language}, ${CAPTION_STYLE_NAMES[c.style as CaptionStyleId] ?? 'Clean line'} style.`;
    }
    case 'music': {
      const kind = musicKind(c);
      if (kind === 'none') return c.sfx ? 'No music. Add a few small sound effects.' : 'No music and no sound effects.';
      const what = kind === 'own' ? (c.trackName ? `your own track, “${str(c.trackName)}”,` : 'your own track') : `“${str(c.style)}” music`;
      const how = c.duck ? 'and lower it while people talk' : 'at one steady level';
      return `Lay ${what} under the speech ${how}.${c.sfx ? ' Add a few small sound effects.' : ''}`;
    }
    case 'export': {
      const size = named(EXPORT_SIZES, Number(c.height))?.name ?? `${Number(c.height) || 1080}p`;
      const shape = named(EXPORT_SHAPES, c.aspect);
      return !shape || shape.id === 'source' ? `Export in the shape it was recorded, at ${size}.` : `Export ${lower(shape.name)} at ${size}.`;
    }
    case 'approval': {
      const where = c.via === 'slack' ? 'in Slack' : c.via === 'email' ? 'by email' : 'here in the editor';
      const who = str(c.approver).trim();
      return who ? `Ask ${who} for a yes ${where}.` : `Ask for a yes ${where} before anything goes out.`;
    }
    case 'schedule': {
      const channel = str(c.channel).trim();
      if (!channel) return 'Nowhere to post yet.';
      if (c.when !== 'weekly') return `Post to ${channel} as soon as it is approved.`;
      return `Post to ${channel} on ${named(WEEK_DAYS, c.day)?.name ?? 'Tuesday'} at ${timeWords(str(c.time, '09:00'))}.`;
    }
    case 'repurpose': {
      const targets = repurposeTargets(c);
      if (!targets.length) return 'No other channels.';
      const use = (t: string) => ctx.workflows?.find(w => w.id === repurposeUses(c, t))?.name ?? null;
      const uses = targets.map(use);
      if (uses.every(u => !u)) return `Then make it again for ${listWords(targets)}.`;
      if (uses.every(u => u && u === uses[0])) return `Then make it again for ${listWords(targets)}, with the “${uses[0]}” workflow.`;
      return `Then make it again for ${listWords(targets.map((t, i) => (uses[i] ? `${t} with the “${uses[i]}” workflow` : t)))}.`;
    }
  }
}

/** The whole workflow in plain words: one entry per step, in order. A step that is off keeps its sentence, to be shown struck through. */
export function workflowSummary(w: Workflow, ctx: WorkflowContext = {}): { key: StepKey; on: boolean; text: string }[] {
  return w.steps.map(s => ({ key: s.key, on: s.on, text: workflowSentence(s, ctx) }));
}

/** The few words under a step's name on the rail. */
export function workflowStepShort(step: WorkflowStep, ctx: WorkflowContext = {}): string {
  const c = step.choice;
  if (!step.on) return 'Skipped';
  switch (step.key) {
    case 'cut': { const n = [c.fillers, c.silences, c.retakes].filter(Boolean).length; return n ? `${n} kind${n === 1 ? '' : 's'}` : 'Nothing'; }
    case 'voice': return named(VOICE_LEVELS, c.clean)?.name ?? 'Light clean';
    case 'colour': return (c.look && c.look !== 'none' ? lookName(c.look, ctx.looks) : null) ?? (c.correct ? 'Corrected' : 'As recorded');
    case 'graphics': { const n = [c.intro, c.title, c.logo].filter(Boolean).length; return n ? `${n} added` : 'None'; }
    case 'captions': return CAPTION_STYLE_NAMES[c.style as CaptionStyleId] ?? 'Clean line';
    case 'music': { const kind = musicKind(c); return kind === 'own' ? 'Your own track' : kind === 'style' ? str(c.style) : c.sfx ? 'Sound effects' : 'No music'; }
    case 'export': return named(EXPORT_SHAPES, c.aspect)?.name ?? 'As recorded';
    case 'approval': return str(c.approver).trim().split(/\s+/)[0] || 'A yes';
    case 'schedule': return str(c.channel).trim() || 'Nowhere yet';
    case 'repurpose': { const n = repurposeTargets(c).length; return `${n} channel${n === 1 ? '' : 's'}`; }
  }
}

/** "Warm studio · Clean line · Warm, light": the three choices people recognise a workflow by. */
export function workflowLine(w: Workflow, ctx: WorkflowContext = {}): string {
  const on = (key: StepKey) => { const s = stepOf(w, key); return s?.on ? s.choice : undefined; };
  const look = lookName(on('colour')?.look, ctx.looks);
  const style = CAPTION_STYLE_NAMES[on('captions')?.style as CaptionStyleId];
  const music = on('music');
  const sound = !music ? null : musicKind(music) === 'own' ? 'Your own track' : musicKind(music) === 'style' ? str(music.style) : 'No music';
  return [look, style, sound].filter(Boolean).join(' · ');
}

/** `stop` keeps the workflow from being saved; `note` only says what to expect. */
export interface WorkflowIssue { level: 'stop' | 'note'; step?: StepKey; text: string }

/** Workflows a repurpose target leads to, followed until one comes round again. Returns the names on the circle, or null. */
function circle(w: Workflow, all: Workflow[]): string[] | null {
  const walk = (at: Workflow, trail: Workflow[]): string[] | null => {
    const step = stepOf(at, 'repurpose');
    if (!step?.on) return null;
    for (const target of repurposeTargets(step.choice)) {
      const next = all.find(x => x.id === repurposeUses(step.choice, target));
      if (!next) continue;
      if (next.id === w.id) return [...trail, at, next].map(x => x.name);
      if (trail.some(x => x.id === next.id) || next.id === at.id) continue;
      const found = walk(next, [...trail, at]);
      if (found) return found;
    }
    return null;
  };
  return walk(w, []);
}

/**
 * What is wrong with a workflow, in plain words. An empty list (or notes only) means it can be saved and run.
 * `ctx.workflows` should hold the library with this workflow as it is being edited.
 */
export function validateWorkflow(w: Workflow, ctx: WorkflowContext = {}): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  const stop = (text: string, step?: StepKey) => issues.push({ level: 'stop', step, text });
  const note = (text: string, step?: StepKey) => issues.push({ level: 'note', step, text });
  const keys = ctx.keys ?? {};
  const all = (ctx.workflows ?? []).map(x => (x.id === w.id ? w : x));
  const on = (key: StepKey): Choice | null => { const s = stepOf(w, key); return s?.on ? s.choice : null; };

  const name = w.name.trim();
  if (!name) stop('Give this workflow a name.');
  else if (all.some(x => x.id !== w.id && x.name.trim().toLowerCase() === name.toLowerCase())) stop(`Another workflow is already called “${name}”. Pick a different name.`);

  if (!w.steps.some(s => s.on && s.key !== 'approval')) {
    stop('Every step is switched off, so this workflow would change nothing. Switch on at least one step.', 'cut');
    return issues;
  }

  const cut = on('cut');
  if (cut && !cut.fillers && !cut.silences && !cut.retakes) stop('Cut is on, but nothing is chosen to take out. Pick at least one, or switch Cut off.', 'cut');

  const colour = on('colour');
  if (colour) {
    const hasLook = !!colour.look && colour.look !== 'none';
    if (hasLook && !lookName(colour.look, ctx.looks)) stop('The look this workflow used is no longer saved. Pick another look.', 'colour');
    else if (!hasLook && !colour.correct) stop('Colour is on, but there is no correction and no look. Pick one, or switch Colour off.', 'colour');
  }

  const graphics = on('graphics');
  if (graphics && !graphics.intro && !graphics.title && !graphics.logo) stop('Graphics is on, but none are chosen. Pick at least one, or switch Graphics off.', 'graphics');

  const captions = on('captions');
  if (captions && named(CAPTION_LANGUAGES, captions.language)?.needsKey && !keys.speech) {
    note(`${named(CAPTION_LANGUAGES, captions.language)!.name} captions need a speech key. Until one is added, captions show the words as spoken.`, 'captions');
  }

  const music = on('music');
  if (music) {
    const kind = musicKind(music);
    if (kind === 'none' && !music.sfx) stop('Music is on, but there is no music and no sound effects. Pick one, or switch Music off.', 'music');
    if (kind === 'own' && !music.track) stop('Choose the track this workflow should use, or pick another kind of music.', 'music');
    if (kind === 'style' && !keys.music) note(`“${str(music.style)}” music needs a music key. Until one is added, videos get no music from this step.`, 'music');
  }

  const approval = stepOf(w, 'approval')?.choice;
  if (approval) {
    const place = named(APPROVAL_PLACES, approval.via);
    if (place?.needsKey && !keys[place.needsKey]) note(`${place.name} is not connected yet. Until it is, the request waits in the editor.`, 'approval');
    if (!str(approval.approver).trim()) note('No one is named, so whoever opens the video gives the yes.', 'approval');
  }

  const schedule = on('schedule');
  if (schedule) {
    if (!str(schedule.channel).trim()) stop('Pick where it posts, or switch Schedule off.', 'schedule');
    else if (!on('export')) stop('Schedule needs Export, or there is no finished video to post. Switch Export on, or Schedule off.', 'schedule');
    else if (!keys.posting) note(`${str(schedule.channel)} is not connected yet. Until it is, the video waits here once it is approved.`, 'schedule');
  }

  const repurpose = on('repurpose');
  if (repurpose) {
    const targets = repurposeTargets(repurpose);
    if (!targets.length) stop('Pick at least one other channel, or switch Repurpose off.', 'repurpose');
    for (const t of targets) {
      const id = repurposeUses(repurpose, t);
      if (id === w.id) stop(`The ${t} version cannot be made by this same workflow. Pick another one.`, 'repurpose');
      else if (!all.some(x => x.id === id)) stop(`Pick the workflow that makes the ${t} version.`, 'repurpose');
    }
    if (!issues.some(i => i.level === 'stop' && i.step === 'repurpose')) {
      const round = circle(w, all);
      if (round) stop(`Repurpose would go round in a circle: ${round.map(n => `“${n}”`).join(' to ')}. Change one of them.`, 'repurpose');
    }
  }
  return issues;
}

export const workflowStops = (w: Workflow, ctx: WorkflowContext = {}): WorkflowIssue[] => validateWorkflow(w, ctx).filter(i => i.level === 'stop');

const DEFAULT_CHOICES: Record<StepKey, Choice> = Object.fromEntries(defaultWorkflows()[0]!.steps.map(s => [s.key, s.choice])) as Record<StepKey, Choice>;

/**
 * A workflow with all ten steps in order and every choice filled in, whatever was stored.
 * Older libraries are read through this: 'next-slot' becomes "as soon as approved", approval is always on,
 * and Repurpose with no channel is off.
 */
export function normalizeWorkflow(w: Workflow): Workflow {
  const steps = STEP_KEYS.map((key): WorkflowStep => {
    const had = w.steps.find(s => s.key === key);
    const choice: Choice = { ...DEFAULT_CHOICES[key], ...(had?.choice ?? {}) };
    if (key === 'schedule') {
      if (choice.when !== 'weekly') choice.when = 'approved';
      if (!named(WEEK_DAYS, choice.day)) choice.day = 'tue';
      if (!/^\d{1,2}:\d{2}$/.test(str(choice.time))) choice.time = '09:00';
    }
    if (key === 'approval' && !named(APPROVAL_PLACES, choice.via)) choice.via = 'editor';
    // Repurpose with no channel chosen has nothing to do: it reads as off until one is picked.
    const on = key === 'approval' ? true : key === 'repurpose' && !repurposeTargets(choice).length ? false : had?.on ?? true;
    return { key, on, choice };
  });
  return { id: w.id, name: w.name, usedOn: w.usedOn ?? 0, steps };
}

/** A name no other workflow has: "New workflow", then "New workflow 2". */
export function freeWorkflowName(base: string, existing: Workflow[]): string {
  const taken = new Set(existing.map(w => w.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/** A fresh workflow: every step on with the usual choices, nothing posted or repurposed until that is chosen. */
export function newWorkflow(existing: Workflow[]): Workflow {
  const base = normalizeWorkflow({ id: newId('wf'), name: freeWorkflowName('New workflow', existing), usedOn: 0, steps: [] });
  return {
    ...base,
    steps: base.steps.map(s => {
      if (s.key === 'colour') return { ...s, choice: { ...s.choice, look: 'clean-daylight' } };
      if (s.key === 'music') return { ...s, choice: { ...s.choice, style: 'none', sfx: true } };
      if (s.key === 'approval') return { ...s, choice: { ...s.choice, via: 'editor' } };
      if (s.key === 'schedule' || s.key === 'repurpose') return { ...s, on: false, choice: s.key === 'schedule' ? { ...s.choice, channel: 'LinkedIn' } : s.choice };
      return s;
    }),
  };
}

/** A copy with its own id and name: "LinkedIn talking head copy". */
export function duplicateWorkflow(w: Workflow, existing: Workflow[]): Workflow {
  return { ...normalizeWorkflow(w), id: newId('wf'), name: freeWorkflowName(`${w.name.trim() || 'Workflow'} copy`, existing), usedOn: 0, steps: normalizeWorkflow(w).steps.map(s => ({ ...s, choice: { ...s.choice } })) };
}

/** The question each step's panel asks. */
export const WORKFLOW_QUESTIONS: Record<StepKey, string> = {
  cut: 'What should be cut', voice: 'How clean should the voice be', colour: 'Which look goes on', graphics: 'Which graphics go on',
  captions: 'How should captions look', music: 'What should it sound like', export: 'What gets exported', approval: 'Who says yes',
  schedule: 'Where and when it posts', repurpose: 'Where else should it go',
};
