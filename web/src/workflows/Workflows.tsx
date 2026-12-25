import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  APPROVAL_PLACES, BUILT_IN_LOOKS, CAPTION_LANGUAGES, CAPTION_STYLE_NAMES, EXPORT_SHAPES, EXPORT_SIZES, gradeRGBA, MUSIC_STYLES, POST_CHANNELS, REPURPOSE_CHANNELS,
  repurposeTargets, repurposeUses, resolveLook, secondsWords, SILENCE_LENGTHS, STEP_NAMES, validateWorkflow, VOICE_LEVELS, WEEK_DAYS, WORKFLOW_QUESTIONS,
  workflowStepShort, workflowSummary, type SavedLook, type Workflow, type WorkflowIssue, type WorkflowStep,
} from '@bmv/shared';
import { isMock } from '../api';
import { Icon } from '../components/Icon';
import { Face, Pill, Switch } from '../components/parts';
import { AUDIO_TYPES, keepTrack } from '../editor/audioActions';
import { SCENE_SVG } from '../lib/scene';
import { savedLooks, useLibrary } from '../state/library';
import { addWorkflow, context, copyWorkflow, edit, editStep, pickStep, pickWorkflow, removeWorkflow, shown, useWorkflows } from './state';

type Choice = WorkflowStep['choice'];
type SetChoice = (patch: Choice) => void;

const used = (n: number) => (n ? `Used on ${n} video${n === 1 ? '' : 's'}` : 'Not used yet');
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function KeyTag() {
  return <span className="ve-keytag"><Icon name="key" size={12} />Needs a key</span>;
}

/** One choice out of a few: chips, one pressed. */
function Pick<T extends string | number>({ label, value, options, onPick }: { label: string; value: unknown; options: { id: T; name: string; needsKey?: boolean }[]; onPick(id: T): void }) {
  return (
    <div className="ve-sec">
      <div className="ve-lab">{label}</div>
      <div className="ve-chips" role="group" aria-label={label}>
        {options.map(o => <button key={o.id} className="ve-chip" aria-pressed={o.id === value} onClick={() => onPick(o.id)}>{o.name}{o.needsKey && <KeyTag />}</button>)}
      </div>
    </div>
  );
}

/** Any number out of a few: soft chips with a tick. */
function Many({ label, options, onToggle }: { label: string; options: { id: string; name: string; on: boolean }[]; onToggle(id: string, on: boolean): void }) {
  return (
    <div className="ve-sec">
      <div className="ve-lab">{label}</div>
      <div className="ve-chips" role="group" aria-label={label}>
        {options.map(o => <button key={o.id} className="ve-chip ve-chip--soft" aria-pressed={o.on} onClick={() => onToggle(o.id, !o.on)}>{o.on && <Icon name="tick" size={14} />}{o.name}</button>)}
      </div>
    </div>
  );
}

const TW = 236, TH = 148;
/** The drawn room as pixels, once, so every look card can show the look through the real formula. */
function useScene(): ImageData | null {
  const [frame, setFrame] = useState<ImageData | null>(null);
  useEffect(() => {
    let live = true;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = TW; canvas.height = TH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx || !live) return;
      const scale = Math.max(TW / img.width, TH / img.height);
      ctx.drawImage(img, (TW - img.width * scale) / 2, (TH - img.height * scale) / 2, img.width * scale, img.height * scale);
      setFrame(ctx.getImageData(0, 0, TW, TH));
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(SCENE_SVG);
    return () => { live = false; };
  }, []);
  return frame;
}

function LookCard({ frame, id, name, on, saved, onPick }: { frame: ImageData | null; id: string; name: string; on: boolean; saved: SavedLook[]; onPick(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !frame) return;
    const copy = new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height);
    gradeRGBA(copy.data, resolveLook({ correct: false, lookId: id, strength: 1, warmth: 0, contrast: 0, saturation: 0 }, saved));
    ctx.putImageData(copy, 0, 0);
  }, [frame, id, saved]);
  return (
    <button className="ve-look" aria-pressed={on} data-look={id} onClick={onPick}>
      <canvas ref={canvas} className="ve-shot ve-lookshot" width={TW} height={TH} aria-hidden="true" />
      <b>{name}</b>
    </button>
  );
}

function ColourChoices({ c, set }: { c: Choice; set: SetChoice }) {
  const looks = useLibrary(s => s.looks);
  const frame = useScene();
  const all = useMemo(() => [...BUILT_IN_LOOKS, ...savedLooks(looks)], [looks]);
  return (
    <>
      <Many label="First" options={[{ id: 'correct', name: 'Correct the footage', on: !!c.correct }]} onToggle={(_, on) => set({ correct: on })} />
      <div className="ve-sec">
        <div className="ve-lab">Look</div>
        <div className="ve-looks" role="group" aria-label="Look">
          {all.map(l => <LookCard key={l.id} frame={frame} id={l.id} name={l.name} on={c.look === l.id} saved={looks} onPick={() => set({ look: l.id })} />)}
          <LookCard frame={frame} id="none" name="No look" on={!c.look || c.look === 'none'} saved={looks} onPick={() => set({ look: 'none' })} />
        </div>
      </div>
    </>
  );
}

function MusicChoices({ c, set }: { c: Choice; set: SetChoice }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const style = String(c.style ?? 'none');
  // A style an older library names is still shown, so nothing changes by just looking.
  const styles = MUSIC_STYLES.includes(style) || style === 'own' || style === 'none' ? MUSIC_STYLES : [...MUSIC_STYLES, style];
  const use = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      // A workflow's track is kept with the workflows, so every video it edits can use it.
      const track = await keepTrack(file, null);
      if (track) set({ style: 'own', track: track.file, trackName: track.name });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Pick label="Music" value={style} onPick={id => set({ style: id })} options={[...styles.map(s => ({ id: s, name: s, needsKey: true })), { id: 'own', name: 'Your own track' }, { id: 'none', name: 'No music' }]} />
      {style === 'own' && (
        <div className="ve-opt ve-sec ve-wftrack">
          <span className="ve-opt-ic ve-opt-ic--gold"><Icon name="note" size={18} /></span>
          <div className="ve-opt-t ve-opt-t--fit"><b>{c.trackName ? String(c.trackName) : 'No track chosen yet'}</b><small>{!c.track ? 'MP3, WAV or M4A' : String(c.track).startsWith('local:') ? (isMock ? 'Kept in this browser' : 'Only in the browser it was added in. Choose it again, so videos can use it.') : 'Kept with this workflow'}</small></div>
          <span className="ve-sp" />
          <input ref={input} type="file" accept={AUDIO_TYPES} hidden aria-label="The workflow’s music file" onChange={e => { void use(e.target.files?.[0]); e.target.value = ''; }} />
          <button className="ve-btn ve-btn--s" disabled={busy} onClick={() => input.current?.click()}><Icon name="up" size={14} />{busy ? 'Reading it' : c.track ? 'Change' : 'Choose a track'}</button>
        </div>
      )}
      {style !== 'none' && <Pick label="While people talk" value={c.duck ? 'duck' : 'level'} onPick={id => set({ duck: id === 'duck' })} options={[{ id: 'duck', name: 'Lower the music' }, { id: 'level', name: 'Keep one level' }]} />}
      <Pick label="Sound effects" value={c.sfx ? 'some' : 'none'} onPick={id => set({ sfx: id === 'some' })} options={[{ id: 'some', name: 'A few small hits' }, { id: 'none', name: 'None' }]} />
    </>
  );
}

function ApprovalChoices({ c, set }: { c: Choice; set: SetChoice }) {
  const name = String(c.approver ?? '');
  return (
    <>
      <div className="ve-sec">
        <div className="ve-lab" id="ve-wf-who">Who says yes</div>
        <div className="ve-row ve-wfwho">
          {name.trim() && <Face name={name} />}
          <input className="ve-in" value={name} placeholder="Their name" aria-labelledby="ve-wf-who" onChange={e => set({ approver: e.target.value })} onBlur={e => set({ approver: e.target.value.trim() })} />
        </div>
      </div>
      <Pick label="Asked" value={c.via} onPick={id => set({ via: id })} options={APPROVAL_PLACES.map(p => ({ id: p.id, name: p.name, needsKey: !!p.needsKey }))} />
      <p className="ve-hs ve-wfalways">People approve every video before it goes out, so this step cannot be skipped.</p>
    </>
  );
}

function ScheduleChoices({ c, set }: { c: Choice; set: SetChoice }) {
  return (
    <>
      <Pick label="Posts to" value={c.channel} onPick={id => set({ channel: id })} options={POST_CHANNELS.map(ch => ({ id: ch, name: ch }))} />
      <Pick label="When" value={c.when === 'weekly' ? 'weekly' : 'approved'} onPick={id => set({ when: id })} options={[{ id: 'approved', name: 'As soon as approved' }, { id: 'weekly', name: 'On a set day' }]} />
      {c.when === 'weekly' && (
        <div className="ve-sec">
          <div className="ve-lab" id="ve-wf-day">Day and time</div>
          <div className="ve-row ve-wfday">
            <div className="ve-chips" role="group" aria-labelledby="ve-wf-day">
              {WEEK_DAYS.map(d => <button key={d.id} className="ve-chip ve-chip--day" aria-pressed={c.day === d.id} aria-label={d.name} title={d.name} onClick={() => set({ day: d.id })}>{d.name.slice(0, 3)}</button>)}
            </div>
            <input className="ve-in ve-num" type="time" value={String(c.time ?? '09:00')} aria-label="Time" onChange={e => e.target.value && set({ time: e.target.value })} />
          </div>
        </div>
      )}
    </>
  );
}

function RepurposeChoices({ c, set, workflow, all }: { c: Choice; set: SetChoice; workflow: Workflow; all: Workflow[] }) {
  const targets = repurposeTargets(c);
  const others = all.filter(w => w.id !== workflow.id);
  const toggle = (id: string, on: boolean) => {
    const next = REPURPOSE_CHANNELS.filter(ch => (ch === id ? on : targets.includes(ch)));
    // A channel that is named like a workflow starts with that workflow.
    const guess = others.find(w => w.name.toLowerCase() === id.toLowerCase())?.id ?? '';
    set({ targets: next.join('|'), ...(on && !repurposeUses(c, id) ? { [`use:${id}`]: guess } : {}) });
  };
  return (
    <>
      <Many label="Also make it for" options={REPURPOSE_CHANNELS.map(ch => ({ id: ch, name: ch, on: targets.includes(ch) }))} onToggle={toggle} />
      {targets.length > 0 && (
        <div className="ve-sec">
          <div className="ve-lab">Which workflow makes each one</div>
          {targets.map(t => (
            <label key={t} className="ve-opt ve-wfuse">
              <span className="ve-opt-ic ve-opt-ic--blue"><Icon name="film" size={18} /></span>
              <b>{t}</b>
              <span className="ve-sp" />
              <select className="ve-in" value={others.some(w => w.id === repurposeUses(c, t)) ? repurposeUses(c, t) : ''} aria-label={`Workflow for ${t}`} onChange={e => set({ [`use:${t}`]: e.target.value })}>
                <option value="">Pick a workflow</option>
                {others.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}
    </>
  );
}

function Choices({ workflow, step, all }: { workflow: Workflow; step: WorkflowStep; all: Workflow[] }) {
  const c = step.choice;
  const set: SetChoice = patch => editStep(workflow.id, step.key, { choice: patch });
  switch (step.key) {
    case 'cut':
      return (
        <>
          <Many label="Take out" onToggle={(id, on) => set({ [id]: on })} options={[{ id: 'fillers', name: 'Filler words', on: !!c.fillers }, { id: 'silences', name: 'Silences', on: !!c.silences }, { id: 'retakes', name: 'Retakes, keeping the best take', on: !!c.retakes }]} />
          {!!c.silences && <Pick label="Silences longer than" value={Number(c.silenceOver) || 1} onPick={id => set({ silenceOver: id })} options={SILENCE_LENGTHS.map(n => ({ id: n, name: upper(secondsWords(n)) }))} />}
        </>
      );
    case 'voice': return <Pick label="How clean" value={c.clean} onPick={id => set({ clean: id })} options={VOICE_LEVELS} />;
    case 'colour': return <ColourChoices c={c} set={set} />;
    case 'graphics':
      return <Many label="Add" onToggle={(id, on) => set({ [id]: on })} options={[{ id: 'intro', name: 'Brand intro', on: !!c.intro }, { id: 'title', name: 'Name titles', on: !!c.title }, { id: 'logo', name: 'Logo in the corner', on: !!c.logo }]} />;
    case 'captions':
      return (
        <>
          <Pick label="Style" value={c.style} onPick={id => set({ style: id })} options={Object.entries(CAPTION_STYLE_NAMES).map(([id, name]) => ({ id, name }))} />
          <Pick label="Language" value={c.language} onPick={id => set({ language: id })} options={CAPTION_LANGUAGES.map(l => ({ id: l.id, name: l.name, needsKey: !!l.needsKey }))} />
        </>
      );
    case 'music': return <MusicChoices c={c} set={set} />;
    case 'export':
      return (
        <>
          <Pick label="Shape" value={c.aspect} onPick={id => set({ aspect: id })} options={EXPORT_SHAPES} />
          <Pick label="Quality" value={Number(c.height)} onPick={id => set({ height: id })} options={EXPORT_SIZES} />
        </>
      );
    case 'approval': return <ApprovalChoices c={c} set={set} />;
    case 'schedule': return <ScheduleChoices c={c} set={set} />;
    case 'repurpose': return <RepurposeChoices c={c} set={set} workflow={workflow} all={all} />;
  }
}

/** The name as a heading; "Rename" turns it into a field. Enter or leaving keeps it, Escape puts it back. */
function Name({ workflow, editing, onDone }: { workflow: Workflow; editing: boolean; onDone(): void }) {
  const [draft, setDraft] = useState(workflow.name);
  const cancelled = useRef(false);
  useEffect(() => { setDraft(workflow.name); cancelled.current = false; }, [workflow.name, workflow.id, editing]);
  if (!editing) return <h1 className="ve-t1">{workflow.name || 'No name yet'}</h1>;
  const keep = () => { if (!cancelled.current) edit(workflow.id, w => ({ ...w, name: draft.trim() })); onDone(); };
  return (
    <input
      className="ve-in ve-t1 ve-wfname" value={draft} autoFocus aria-label="Workflow name" maxLength={60}
      onFocus={e => e.target.select()} onChange={e => setDraft(e.target.value)} onBlur={keep}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { cancelled.current = true; e.currentTarget.blur(); } }}
    />
  );
}

function Issues({ issues }: { issues: WorkflowIssue[] }) {
  if (!issues.length) return null;
  return (
    <div className="ve-wfstops" role="alert">
      <b><Icon name="warn" size={15} />{issues.length === 1 ? 'One thing to fix before this can be saved' : `${issues.length} things to fix before this can be saved`}</b>
      <ul>
        {issues.map(i => <li key={i.text}>{i.step ? <button className="ve-link" onClick={() => pickStep(i.step!)}>{STEP_NAMES[i.step]}</button> : null}<span>{i.text}</span></li>)}
      </ul>
    </div>
  );
}

function Panel({ workflow, step, number, notes, all }: { workflow: Workflow; step: WorkflowStep; number: number; notes: WorkflowIssue[]; all: Workflow[] }) {
  let state: ReactNode = step.on ? 'On' : 'Skipped in this workflow';
  if (step.key === 'approval') state = <><Icon name="lock" size={14} />Always on</>;
  return (
    <div className="ve-card ve-panel" data-panel={step.key}>
      <div className="ve-eyebrow">Step {number} · {STEP_NAMES[step.key]}<span className="ve-who">{state}</span></div>
      <h2>{WORKFLOW_QUESTIONS[step.key]}</h2>
      <Choices workflow={workflow} step={step} all={all} />
      {notes.map(n => <p key={n.text} className="ve-wfnote"><Icon name="key" size={14} /><span>{n.text}</span></p>)}
    </div>
  );
}

/** The workflow builder: the list, the ten steps with a switch each, the chosen step's choices, and the whole thing in plain words. */
export function Workflows() {
  const stored = useLibrary(s => s.workflows);
  const looks = useLibrary(s => s.looks);
  const { picked, step: stepKey, drafts } = useWorkflows();
  const [renaming, setRenaming] = useState(false);
  const all = useMemo(() => shown(stored, drafts), [stored, drafts]);
  const workflow = all.find(w => w.id === picked) ?? all[0];
  useEffect(() => { setRenaming(false); }, [workflow?.id]);
  // The looks are part of what the sentences and the checks read.
  const ctx = useMemo(() => ({ ...context(all), looks }), [all, looks]);
  const issues = useMemo(() => (workflow ? validateWorkflow(workflow, ctx) : []), [workflow, ctx]);
  if (!workflow) return <main className="ve-screen ve-screen--scroll" />;
  const dirty = !!drafts[workflow.id];
  const stops = issues.filter(i => i.level === 'stop');
  const summary = workflowSummary(workflow, ctx);
  const step = workflow.steps.find(s => s.key === stepKey) ?? workflow.steps[0]!;
  const number = workflow.steps.indexOf(step) + 1;

  return (
    <main className="ve-screen ve-screen--scroll">
      <div className="ve-wfpage">
        <aside className="ve-wfside">
          <h3>Workflows</h3>
          {all.map(w => (
            <button key={w.id} className="ve-wfi" aria-current={w.id === workflow.id} onClick={() => pickWorkflow(w.id)}>
              <span className="ve-wfi-n">{w.name || 'No name yet'}</span>
              <small>{used(w.usedOn)}{drafts[w.id] && <em> · Not saved</em>}</small>
            </button>
          ))}
          <button className="ve-btn ve-btn--s ve-wfnew" onClick={() => void addWorkflow()}><Icon name="plus" size={14} />New workflow</button>
        </aside>
        <div className="ve-wfmain">
          <div className="ve-wfhead">
            <div className="ve-wfhead-t">
              <div className="ve-row ve-wfhead-n">
                <Name workflow={workflow} editing={renaming} onDone={() => setRenaming(false)} />
                {dirty && <Pill tone="orange" icon="dot">Unsaved changes</Pill>}
              </div>
              <p className="ve-sub">Every video dropped on this workflow goes through these steps, in this order.</p>
            </div>
            <div className="ve-wfacts">
              <button className="ve-btn ve-btn--s" onClick={() => setRenaming(true)}><Icon name="pen" size={14} />Rename</button>
              <button className="ve-btn ve-btn--s" onClick={() => void copyWorkflow(workflow)}><Icon name="copy" size={14} />Duplicate</button>
              <button className="ve-btn ve-btn--s" onClick={() => void removeWorkflow(workflow)}><Icon name="trash" size={14} />Delete</button>
            </div>
          </div>
          {dirty && <Issues issues={stops} />}
          <div className="ve-rail ve-rail--edit" aria-label="Workflow steps, editing">
            {workflow.steps.map((s, i) => (
              <div key={s.key} className={`ve-step${s.key === step.key ? ' is-sel' : ''}${s.on ? '' : ' is-off'}`} data-state={s.on ? 'done' : 'wait'} data-wstep={s.key} onClick={() => pickStep(s.key)}>
                <span className="ve-step-top">
                  <span className="ve-st">{s.on ? i + 1 : <Icon name="minus" size={14} />}</span>
                  <span className="ve-step-sw" onClick={e => e.stopPropagation()} title={s.key === 'approval' ? 'People approve every video before it goes out' : undefined}>
                    <Switch on={s.on} label={`${STEP_NAMES[s.key]} step`} disabled={s.key === 'approval'} onChange={on => { editStep(workflow.id, s.key, { on }); pickStep(s.key); }} />
                  </span>
                </span>
                <button className="ve-step-main" aria-current={s.key === step.key} onClick={() => pickStep(s.key)}><b>{STEP_NAMES[s.key]}</b><i>{workflowStepShort(s, ctx)}</i></button>
              </div>
            ))}
          </div>
          <div className="ve-wfgrid">
            <Panel workflow={workflow} step={step} number={number} all={all} notes={issues.filter(i => i.level === 'note' && i.step === step.key && step.on)} />
            <div className="ve-card ve-recipe">
              <h3>The whole workflow, in plain words</h3>
              {summary.map((s, i) => (
                <button key={s.key} data-say={s.key} aria-current={s.key === step.key} className={s.on ? undefined : 'is-off'} onClick={() => pickStep(s.key)}>
                  <i>{i + 1}</i><span>{s.on ? s.text : <><s>{s.text}</s><em>Skipped</em></>}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
