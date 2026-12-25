import { describe, expect, it } from 'vitest';
import {
  defaultWorkflows, duplicateWorkflow, newWorkflow, normalizeWorkflow, stepOf, validateWorkflow, workflowLine, workflowSentence, workflowStepShort, workflowStops, workflowSummary,
  CAPTION_LANGUAGES, EXPORT_SHAPES, EXPORT_SIZES, SILENCE_LENGTHS, VOICE_LEVELS, WEEK_DAYS,
} from './index';
import type { SavedLook, StepKey, Workflow, WorkflowStep } from './index';

const looks: SavedLook[] = [{ id: 'look-brand', name: 'Brand look', by: 'the team', warmth: 0, contrast: 0, saturation: 0, tint: 0, fade: 0 }];
const library = (): Workflow[] => defaultWorkflows().map(normalizeWorkflow);
const set = (w: Workflow, key: StepKey, choice: WorkflowStep['choice'], on?: boolean): Workflow =>
  ({ ...w, steps: w.steps.map(s => (s.key === key ? { ...s, on: on ?? s.on, choice: { ...s.choice, ...choice } } : s)) });
const say = (w: Workflow, key: StepKey, all: Workflow[] = library()) => workflowSentence(stepOf(w, key)!, { looks, workflows: all });

/** Every sentence must be finished prose: no blanks where a value should be. */
function wellFormed(text: string): void {
  expect(text).toMatch(/^[A-Z“]/);
  expect(text).toMatch(/\.$/);
  expect(text).not.toMatch(/undefined|null|NaN|\[object|true|false/);
  expect(text).not.toMatch(/ {2}| ,| \.|,,|\.\.|, and|,\./);
  expect(text).not.toMatch(/!/);
}

describe('the workflow in plain words', () => {
  const [linkedin] = library();
  it('reads the approved sample workflow as designed', () => {
    const all = library();
    const w = set(set(set(all[0]!, 'approval', { approver: 'Emma Clarke', via: 'slack' }), 'schedule', { when: 'weekly', day: 'tue', time: '09:00' }), 'repurpose', { targets: 'Reels 9:16|YouTube Shorts', 'use:Reels 9:16': 'wf-reels', 'use:YouTube Shorts': 'wf-reels' });
    expect(workflowSummary(w, { looks, workflows: all }).map(s => s.text)).toEqual([
      'Cut filler words, silences over 1 second and retakes, keeping the best take.',
      'Give the voice a light clean.',
      'Correct the colour, then apply Warm studio.',
      'Add brand intro, name titles and logo in the corner.',
      'Caption it in English, Clean line style.',
      'Lay “Warm, light” music under the speech and lower it while people talk. Add a few small sound effects.',
      'Export wide 16:9 at 1080p.',
      'Ask Emma Clarke for a yes in Slack.',
      'Post to LinkedIn on Tuesday at 9:00.',
      'Then make it again for Reels 9:16 and YouTube Shorts, with the “Reels 9:16” workflow.',
    ]);
  });
  it('reads every cut combination', () => {
    expect(say(set(linkedin!, 'cut', { fillers: false, silences: true, silenceOver: 0.5, retakes: false }), 'cut')).toBe('Cut silences over half a second.');
    expect(say(set(linkedin!, 'cut', { fillers: true, silences: true, silenceOver: 1.5, retakes: false }), 'cut')).toBe('Cut filler words and silences over 1.5 seconds.');
    expect(say(set(linkedin!, 'cut', { fillers: false, silences: false, retakes: true }), 'cut')).toBe('Cut retakes, keeping the best take.');
    expect(say(set(linkedin!, 'cut', { fillers: false, silences: false, retakes: false }), 'cut')).toBe('Cut nothing.');
  });
  it('reads every colour combination, with saved looks', () => {
    expect(say(set(linkedin!, 'colour', { correct: false, look: 'look-brand' }), 'colour')).toBe('Apply Brand look.');
    expect(say(set(linkedin!, 'colour', { correct: true, look: 'none' }), 'colour')).toBe('Correct the colour.');
    expect(say(set(linkedin!, 'colour', { correct: false, look: 'none' }), 'colour')).toBe('Leave the colour as recorded.');
    expect(say(set(linkedin!, 'colour', { correct: true, look: 'look-gone' }), 'colour')).toBe('Correct the colour, then apply a look.');
  });
  it('reads music with and without each part', () => {
    expect(say(set(linkedin!, 'music', { style: 'none', sfx: true }), 'music')).toBe('No music. Add a few small sound effects.');
    expect(say(set(linkedin!, 'music', { style: 'none', sfx: false }), 'music')).toBe('No music and no sound effects.');
    expect(say(set(linkedin!, 'music', { style: 'Upbeat', duck: false, sfx: false }), 'music')).toBe('Lay “Upbeat” music under the speech at one steady level.');
    expect(say(set(linkedin!, 'music', { style: 'own', trackName: 'Our theme', track: 'local:x', duck: true, sfx: false }), 'music')).toBe('Lay your own track, “Our theme”, under the speech and lower it while people talk.');
    expect(say(set(linkedin!, 'music', { style: 'own', duck: false, sfx: true }), 'music')).toBe('Lay your own track under the speech at one steady level. Add a few small sound effects.');
  });
  it('reads export, approval, schedule and repurpose', () => {
    expect(say(set(linkedin!, 'export', { aspect: 'source', height: 2160 }), 'export')).toBe('Export in the shape it was recorded, at 4K.');
    expect(say(set(linkedin!, 'export', { aspect: '9:16', height: 720 }), 'export')).toBe('Export tall 9:16 at 720p.');
    expect(say(set(linkedin!, 'approval', { approver: '', via: 'editor' }), 'approval')).toBe('Ask for a yes here in the editor before anything goes out.');
    expect(say(set(linkedin!, 'approval', { approver: 'Raj Mehta', via: 'email' }), 'approval')).toBe('Ask Raj Mehta for a yes by email.');
    expect(say(linkedin!, 'schedule')).toBe('Post to LinkedIn as soon as it is approved.');
    expect(say(set(linkedin!, 'schedule', { channel: '' }), 'schedule')).toBe('Nowhere to post yet.');
    expect(say(set(linkedin!, 'schedule', { when: 'weekly', day: 'thu', time: '17:30' }), 'schedule')).toBe('Post to LinkedIn on Thursday at 17:30.');
    expect(say(linkedin!, 'repurpose')).toBe('No other channels.');
    expect(say(set(linkedin!, 'repurpose', { targets: 'Reels 9:16|YouTube', 'use:Reels 9:16': 'wf-reels', 'use:YouTube': 'wf-youtube' }), 'repurpose')).toBe('Then make it again for Reels 9:16 with the “Reels 9:16” workflow and YouTube with the “YouTube long form” workflow.');
    expect(say(set(linkedin!, 'repurpose', { targets: 'Reels 9:16' }), 'repurpose')).toBe('Then make it again for Reels 9:16.');
  });
  it('is finished prose for every combination of choices', () => {
    const all = library();
    const bools = [true, false];
    const variants: Workflow[] = [];
    for (const fillers of bools) for (const silences of bools) for (const retakes of bools) for (const silenceOver of SILENCE_LENGTHS) variants.push(set(linkedin!, 'cut', { fillers, silences, retakes, silenceOver }));
    for (const v of VOICE_LEVELS) variants.push(set(linkedin!, 'voice', { clean: v.id }));
    for (const correct of bools) for (const look of ['none', 'warm-studio', 'look-brand', 'gone']) variants.push(set(linkedin!, 'colour', { correct, look }));
    for (const intro of bools) for (const title of bools) for (const logo of bools) variants.push(set(linkedin!, 'graphics', { intro, title, logo }));
    for (const l of CAPTION_LANGUAGES) for (const style of ['clean-line', 'word-by-word', 'bold-pop']) variants.push(set(linkedin!, 'captions', { language: l.id, style }));
    for (const style of ['none', 'own', 'Warm, light', 'Calm, steady']) for (const duck of bools) for (const sfx of bools) for (const trackName of ['', 'Theme.mp3']) variants.push(set(linkedin!, 'music', { style, duck, sfx, trackName }));
    for (const s of EXPORT_SHAPES) for (const z of EXPORT_SIZES) variants.push(set(linkedin!, 'export', { aspect: s.id, height: z.id }));
    for (const approver of ['', 'Emma Clarke']) for (const via of ['editor', 'slack', 'email']) variants.push(set(linkedin!, 'approval', { approver, via }));
    for (const channel of ['', 'LinkedIn']) for (const when of ['approved', 'weekly', 'next-slot']) for (const d of WEEK_DAYS) variants.push(set(linkedin!, 'schedule', { channel, when, day: d.id, time: '07:05' }));
    for (const targets of ['', 'Reels 9:16', 'Reels 9:16|YouTube Shorts', 'Reels 9:16|YouTube Shorts|YouTube']) for (const a of ['', 'wf-reels']) for (const b of ['', 'wf-reels', 'wf-youtube']) variants.push(set(linkedin!, 'repurpose', { targets, 'use:Reels 9:16': a, 'use:YouTube Shorts': b, 'use:YouTube': b }));
    const seen = new Set<string>();
    for (const w of variants) for (const s of workflowSummary(w, { looks, workflows: all })) { wellFormed(s.text); seen.add(s.text); }
    expect(seen.size).toBeGreaterThan(100);
    if (process.env.SHOW) console.log([...seen].join("\n"));
    for (const w of variants) for (const s of w.steps) expect(workflowStepShort(s, { looks, workflows: all })).toMatch(/^[A-Z0-9“]/);
  });
  it('has a short label per step, and one line for Home', () => {
    const w = linkedin!;
    expect(w.steps.map(s => workflowStepShort(s, { looks }))).toEqual(['3 kinds', 'Light clean', 'Warm studio', '3 added', 'Clean line', 'Warm, light', 'Wide 16:9', 'A yes', 'LinkedIn', 'Skipped']);
    expect(workflowStepShort({ ...stepOf(w, 'music')!, on: false })).toBe('Skipped');
    expect(workflowLine(w, { looks })).toBe('Warm studio · Clean line · Warm, light');
    expect(workflowLine(set(set(w, 'colour', { look: 'look-brand' }), 'music', { style: 'own' }), { looks })).toBe('Brand look · Clean line · Your own track');
    expect(workflowLine(set(w, 'music', {}, false), { looks })).toBe('Warm studio · Clean line');
  });
});

describe('checking a workflow', () => {
  const ctx = () => ({ looks, workflows: library() });
  const [linkedin] = library();
  const stops = (w: Workflow) => workflowStops(w, ctx()).map(i => i.text);
  it('passes the built-in workflows once Repurpose has nothing to complain about', () => {
    for (const w of library()) expect(workflowStops(w, ctx())).toEqual([]);
    expect(stops(set(linkedin!, 'repurpose', {}, true))).toEqual(['Pick at least one other channel, or switch Repurpose off.']);
  });
  it('refuses a workflow with every step off', () => {
    const off = { ...linkedin!, steps: linkedin!.steps.map(s => ({ ...s, on: s.key === 'approval' })) };
    expect(stops(off)).toEqual(['Every step is switched off, so this workflow would change nothing. Switch on at least one step.']);
  });
  it('asks for a name, and a different one', () => {
    const base = set(linkedin!, 'repurpose', {}, false);
    expect(stops({ ...base, name: '  ' })).toEqual(['Give this workflow a name.']);
    expect(stops({ ...base, name: 'reels 9:16' })).toEqual(['Another workflow is already called “reels 9:16”. Pick a different name.']);
  });
  it('catches a step that is on with nothing chosen', () => {
    const base = set(linkedin!, 'repurpose', {}, false);
    expect(stops(set(base, 'cut', { fillers: false, silences: false, retakes: false }))[0]).toMatch(/^Cut is on, but nothing/);
    expect(stops(set(base, 'graphics', { intro: false, title: false, logo: false }))[0]).toMatch(/^Graphics is on, but none/);
    expect(stops(set(base, 'colour', { correct: false, look: 'none' }))[0]).toMatch(/^Colour is on, but there is no correction/);
    expect(stops(set(base, 'colour', { look: 'look-removed' }))).toEqual(['The look this workflow used is no longer saved. Pick another look.']);
    expect(stops(set(base, 'music', { style: 'none', sfx: false }))[0]).toMatch(/^Music is on, but there is no music/);
    expect(stops(set(base, 'music', { style: 'own' }))).toEqual(['Choose the track this workflow should use, or pick another kind of music.']);
    expect(stops(set(base, 'schedule', { channel: '' }))).toEqual(['Pick where it posts, or switch Schedule off.']);
    expect(stops(set(base, 'export', {}, false))[0]).toMatch(/^Schedule needs Export/);
  });
  it('checks where Repurpose leads', () => {
    const all = library();
    const me = all[0]!;
    const check = (w: Workflow, list = all) => workflowStops(w, { looks, workflows: list }).map(i => i.text);
    expect(check(set(me, 'repurpose', { targets: 'Reels 9:16' }, true))).toEqual(['Pick the workflow that makes the Reels 9:16 version.']);
    expect(check(set(me, 'repurpose', { targets: 'Reels 9:16', 'use:Reels 9:16': me.id }, true))).toEqual(['The Reels 9:16 version cannot be made by this same workflow. Pick another one.']);
    const quiet = all.map(w => set(w, 'repurpose', {}, false));
    expect(check(set(quiet[0]!, 'repurpose', { targets: 'Reels 9:16', 'use:Reels 9:16': 'wf-reels' }, true), quiet)).toEqual([]);
    // Reels sends its YouTube version back to LinkedIn: a circle.
    const back = quiet.map(w => (w.id === 'wf-reels' ? set(w, 'repurpose', { targets: 'LinkedIn', 'use:LinkedIn': 'wf-linkedin' }, true) : w));
    expect(check(set(quiet[0]!, 'repurpose', { targets: 'Reels 9:16', 'use:Reels 9:16': 'wf-reels' }, true), back)).toEqual(['Repurpose would go round in a circle: “LinkedIn talking head” to “Reels 9:16” to “LinkedIn talking head”. Change one of them.']);
  });
  it('adds notes for what is not connected yet, and drops them once it is', () => {
    const w = set(set(linkedin!, 'captions', { language: 'hi' }), 'approval', { approver: 'Emma Clarke', via: 'slack' });
    const notes = validateWorkflow(w, ctx()).filter(i => i.level === 'note');
    expect(notes.map(n => n.step)).toEqual(['captions', 'music', 'approval', 'schedule']);
    for (const n of notes) expect(n.text).toMatch(/Until (one|it) is/);
    expect(validateWorkflow(w, { ...ctx(), keys: { music: true, speech: true, slack: true, posting: true } })).toEqual([]);
  });
});

describe('making workflows', () => {
  it('fills in older libraries', () => {
    const old: Workflow = { id: 'x', name: 'Old', usedOn: 3, steps: [{ key: 'cut', on: false, choice: { fillers: true } }, { key: 'approval', on: false, choice: {} }] };
    const w = normalizeWorkflow(old);
    expect(w.steps.map(s => s.key)).toEqual(['cut', 'voice', 'colour', 'graphics', 'captions', 'music', 'export', 'approval', 'schedule', 'repurpose']);
    expect(stepOf(w, 'cut')).toMatchObject({ on: false, choice: { fillers: true, silenceOver: 1 } });
    expect(stepOf(w, 'approval')!.on).toBe(true);
    expect(stepOf(w, 'repurpose')!.on).toBe(false);
    expect(stepOf(normalizeWorkflow(defaultWorkflows()[0]!), 'schedule')!.choice).toMatchObject({ when: 'approved', day: 'tue', time: '09:00' });
    expect(normalizeWorkflow(w)).toEqual(w);
  });
  it('makes a new one that can be saved as it is, and copies with a free name', () => {
    const all = library();
    const fresh = newWorkflow(all);
    expect(fresh.name).toBe('New workflow');
    expect(workflowStops(fresh, { looks, workflows: [...all, fresh] })).toEqual([]);
    expect(newWorkflow([...all, fresh]).name).toBe('New workflow 2');
    const copy = duplicateWorkflow(all[0]!, all);
    expect(copy).toMatchObject({ name: 'LinkedIn talking head copy', usedOn: 0 });
    expect(copy.id).not.toBe(all[0]!.id);
    expect(copy.steps).toEqual(all[0]!.steps);
    expect(duplicateWorkflow(all[0]!, [...all, copy]).name).toBe('LinkedIn talking head copy 2');
  });
});
