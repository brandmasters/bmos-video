import { useEffect, useMemo, useRef, useState } from 'react';
import { BUILT_IN_LOOKS, findLook, gradeRGBA, lookFromParams, newId, resolveLook, type Look, type Project, type SavedLook } from '@bmv/shared';
import { Icon } from '../../components/Icon';
import { Switch, YouFace } from '../../components/parts';
import type { StepView } from '../../lib/steps';
import { player } from '../../player/player';
import { apply, setCompare, undoEdit, useEditor } from '../../state/editor';
import { addLook, currentLooks, removeLook, renameLook, savedLooks, setLooks, useLibrary } from '../../state/library';
import { showToast } from '../../state/toast';
import { Who } from './Who';

const change = (patch: Partial<Look>, say?: string, run?: string) =>
  apply(p => ({ ...p, look: { ...p.look, ...patch }, updatedAt: new Date().toISOString() }), say, 'colour', run);

/** Small pictures are 2x the card's size, cropped to its 16:10 shape. */
const TW = 236, TH = 148;

/**
 * One small copy of the frame on the video now, redrawn when the video moves (at most a few times a second).
 * Each look card runs it through the same formula as the video (`gradeRGBA`).
 */
function useFrame(): ImageData | null {
  const [frame, setFrame] = useState<ImageData | null>(null);
  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.width = TW; canvas.height = TH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let timer = 0, last = 0, bound: HTMLVideoElement | null = null;
    const grab = () => {
      timer = 0;
      const v = player.element;
      if (!ctx) return;
      // The video is still opening: look again shortly.
      if (!v || v.readyState < 2 || !v.videoWidth) { timer = window.setTimeout(grab, 200); return; }
      last = performance.now();
      const scale = Math.max(TW / v.videoWidth, TH / v.videoHeight);
      const w = v.videoWidth * scale, h = v.videoHeight * scale;
      try {
        ctx.drawImage(v, (TW - w) / 2, (TH - h) / 2, w, h);
        setFrame(ctx.getImageData(0, 0, TW, TH));
      } catch { /* a frame that cannot be read leaves the cards as they are */ }
    };
    const soon = () => { if (!timer) timer = window.setTimeout(grab, Math.max(60, 400 - (performance.now() - last))); };
    const bind = () => {
      const v = player.element;
      if (v === bound) return;
      for (const e of ['seeked', 'loadeddata'] as const) { bound?.removeEventListener(e, soon); v?.addEventListener(e, soon); }
      bound = v;
    };
    const moved = () => { bind(); soon(); };
    moved();
    const stop = player.subscribe(moved);
    return () => { stop(); clearTimeout(timer); for (const e of ['seeked', 'loadeddata'] as const) bound?.removeEventListener(e, soon); };
  }, []);
  return frame;
}

function LookShot({ frame, lookId, look, saved }: { frame: ImageData | null; lookId: string; look: Look; saved: SavedLook[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { correct, correction } = look;
  // The card shows the look as a click would leave it: this video's correction, the look at full strength, no fine-tune.
  const params = useMemo(() => resolveLook({ correct, correction, lookId, strength: 1, warmth: 0, contrast: 0, saturation: 0 }, saved), [correct, correction, lookId, saved]);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !frame) return;
    const copy = new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height);
    gradeRGBA(copy.data, params);
    ctx.putImageData(copy, 0, 0);
  }, [frame, params]);
  return <canvas ref={canvas} className="ve-shot ve-lookshot" width={TW} height={TH} aria-hidden="true" />;
}

function By({ look }: { look: SavedLook }) {
  if (look.builtIn) return <>Built in</>;
  if (look.by.toLowerCase() === 'you') return <><YouFace small />By you</>;
  return <><span className="ve-face ve-face--s ve-face--in ve-face--team" aria-hidden="true">{look.by.replace(/^the\s+/i, '').charAt(0).toUpperCase()}</span>By {look.by}</>;
}

/** The chosen saved look can be renamed or removed. Both happen at once and offer Undo. */
function SavedLookRow({ look }: { look: SavedLook }) {
  const [draft, setDraft] = useState(look.name);
  useEffect(() => setDraft(look.name), [look.name, look.id]);
  const rename = () => {
    const name = draft.trim();
    if (!name || name === look.name) { setDraft(look.name); return; }
    const before = look.name;
    renameLook(look.id, name);
    showToast(`Look renamed to “${name}”`, { label: 'Undo', run: () => renameLook(look.id, before) });
  };
  const remove = () => {
    const before = currentLooks();
    removeLook(look.id);
    showToast(`“${look.name}” removed`, { label: 'Undo', run: () => setLooks(before) });
  };
  return (
    <div className="ve-row ve-lookedit">
      <input
        className="ve-in" value={draft} aria-label="Look name" title="Rename this look"
        onChange={e => setDraft(e.target.value)} onBlur={rename}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setDraft(look.name); }}
      />
      <button className="ve-btn ve-btn--s" onClick={remove}><Icon name="x" size={14} />Remove look</button>
    </div>
  );
}

const TUNE: { key: 'warmth' | 'contrast' | 'saturation'; label: string }[] = [
  { key: 'warmth', label: 'Warmth' }, { key: 'contrast', label: 'Contrast' }, { key: 'saturation', label: 'Colour' },
];

export function ColourBench({ project, step }: { project: Project; step: StepView }) {
  const { look } = project;
  const library = useLibrary(s => s.looks);
  const compare = useEditor(s => s.compare);
  const saved = useMemo(() => savedLooks(library), [library]);
  const all = useMemo(() => [...BUILT_IN_LOOKS, ...saved], [saved]);
  const chosen = findLook(look.lookId, saved);
  const frame = useFrame();
  const [name, setName] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const row = useRef<HTMLDivElement>(null);
  // With many saved looks the row scrolls sideways; the chosen one is kept in view.
  useEffect(() => { row.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [look.lookId, all.length]);

  const pick = (l: SavedLook) => {
    if (l.id === look.lookId) change({ lookId: 'none', warmth: 0, contrast: 0, saturation: 0 }, 'Look taken off');
    else change({ lookId: l.id, warmth: 0, contrast: 0, saturation: 0 }, `Look: ${l.name}`);
  };

  const save = () => {
    const typed = name.trim();
    if (!typed) { nameInput.current?.focus(); showToast('Give the look a name first'); return; }
    const made = lookFromParams(newId('look'), typed, 'you', { ...resolveLook(look, saved), correction: null });
    const before = currentLooks();
    addLook(made);
    change({ lookId: made.id, strength: 1, warmth: 0, contrast: 0, saturation: 0 });
    setName('');
    showToast(`“${typed}” saved. Any workflow can use it now.`, { label: 'Undo', run: () => { undoEdit(); setLooks(before); } });
  };

  const title = chosen ? `${look.correct ? 'Corrected, then ' : ''}${chosen.name}` : look.correct ? 'Corrected, no look yet' : 'No look yet';
  return (
    <div className="ve-b" data-b="colour">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 3 · Colour <Who state={step.state} /></div>
        <h2 className="ve-h">{title}</h2>
        <p className="ve-hs">Pick a look. Drag the line on the video to compare.</p>
      </div>
      <div className="ve-bb">
        <div className="ve-opt ve-sec">
          <span className="ve-opt-ic ve-opt-ic--gold"><Icon name="sun" size={18} /></span>
          <div><b>Correct the footage</b><small>Brighter, warmer white, skin tones evened</small></div>
          <span className="ve-sp" />
          <Switch on={look.correct} label="Correct the footage" onChange={on => change({ correct: on }, on ? 'Footage corrected' : 'Correction off')} />
        </div>
        <div className="ve-sec">
          <div className="ve-lab ve-row ve-looks-h">Looks<span className="ve-sp" />{chosen && !chosen.builtIn && <SavedLookRow look={chosen} />}</div>
          <div className="ve-looks ve-looks--row" ref={row}>
            {all.map(l => (
              <button key={l.id} className="ve-look" data-look={l.id} aria-pressed={l.id === look.lookId} title={l.id === look.lookId ? 'Click again to take the look off' : undefined} onClick={() => pick(l)}>
                <LookShot frame={frame} lookId={l.id} look={look} saved={saved} />
                <b>{l.name}</b>
                <small><By look={l} /></small>
              </button>
            ))}
          </div>
        </div>
        <div className="ve-sec">
          <div className="ve-lab">Fine-tune</div>
          <div className="ve-tune ve-tune--4">
            {TUNE.map(t => (
              <label key={t.key}>{t.label}
                <input type="range" min={-50} max={50} value={Math.round(look[t.key] * 100)} onChange={e => change({ [t.key]: Number(e.target.value) / 100 }, undefined, `tune-${t.key}`)} />
              </label>
            ))}
            <label>Strength
              <input type="range" min={0} max={100} value={Math.round(look.strength * 100)} disabled={!chosen} onChange={e => change({ strength: Number(e.target.value) / 100 }, undefined, 'tune-strength')} />
            </label>
          </div>
        </div>
        <div className="ve-sec ve-row ve-lookbar">
          <label className="ve-row ve-cmp"><Switch on={compare} label="Before and after" onChange={setCompare} />Before and after</label>
          <span className="ve-sp" />
          <input
            ref={nameInput} className="ve-in ve-lookname" placeholder="Name this look" aria-label="Name this look" value={name} maxLength={40}
            onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save(); }}
          />
          <button className="ve-btn" onClick={save}>Save as look</button>
        </div>
      </div>
    </div>
  );
}
