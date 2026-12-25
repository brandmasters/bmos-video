import { useEffect, useRef, useState, type ReactNode } from 'react';
import { projectDurations, titleLine, titleParts, updateGraphic, type Graphic, type GraphicKind, type Project } from '@bmv/shared';
import { Icon, type IconName } from '../../components/Icon';
import { Switch } from '../../components/parts';
import type { StepView } from '../../lib/steps';
import { apply, pickGraphic, useEditor } from '../../state/editor';
import { setBrand, useLibrary } from '../../state/library';
import { showToast } from '../../state/toast';
import { GRAPHIC_NAMES, showGraphic, switchGraphic, whenOf } from '../graphicActions';
import { Who } from './Who';

const CORNERS: { id: NonNullable<Graphic['position']>; label: string }[] = [
  { id: 'top-left', label: 'Top left' }, { id: 'top-right', label: 'Top right' }, { id: 'bottom-left', label: 'Bottom left' }, { id: 'bottom-right', label: 'Bottom right' },
];

const edit = (id: string, patch: Parameters<typeof updateGraphic>[2], say?: string) =>
  apply(p => updateGraphic(p, id, patch), say, 'graphics', say ? undefined : `graphic-text-${id}`);

/**
 * A text field that keeps what is being typed (a trailing comma, a space) while the document holds the tidy version.
 * When the document changes to something else (Undo), the field follows it.
 */
function Field({ value, label, tidy, onType }: { value: string; label: string; tidy(text: string): string; onType(text: string): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(d => (tidy(d) === value ? d : value)); }, [value, tidy]);
  return <input className="ve-in ve-gfx-in" value={draft} aria-label={label} onChange={e => { setDraft(e.target.value); onType(e.target.value); }} onBlur={() => setDraft(value)} />;
}

const trimmed = (text: string) => text.trim();
const asTitle = (text: string) => titleLine(titleParts(text));

/** Makes an uploaded logo small enough to keep in the library: a PNG no larger than 512 px. */
async function readLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('Not a picture')); img.src = url; });
    const w = img.naturalWidth || 512, h = img.naturalHeight || 512;
    const scale = Math.min(1, 512 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function LogoChoice() {
  const brand = useLibrary(s => s.brand);
  const input = useRef<HTMLInputElement>(null);
  const use = async (file: File | undefined) => {
    if (!file) return;
    try {
      const logo = await readLogo(file);
      const before = brand;
      setBrand({ ...brand, logo });
      showToast('Your logo is on', { label: 'Undo', run: () => setBrand(before) });
    } catch {
      showToast('That file is not a picture. Try a PNG, JPG or SVG.');
    }
  };
  const back = () => {
    const before = brand;
    const { logo: _gone, ...rest } = brand;
    setBrand(rest);
    showToast('Back to the flower', { label: 'Undo', run: () => setBrand(before) });
  };
  return (
    <>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden aria-label="Your logo file" onChange={e => { void use(e.target.files?.[0]); e.target.value = ''; }} />
      {brand.logo
        ? <button className="ve-btn ve-btn--s" onClick={back}>Use the flower</button>
        : <button className="ve-btn ve-btn--s" onClick={() => input.current?.click()}><Icon name="up" size={14} />Use your logo</button>}
    </>
  );
}

function Row({ project, kind, icon, line, children }: { project: Project; kind: GraphicKind; icon: IconName; line(when: string | null, whole: boolean): string; children?: (g: Graphic) => ReactNode }) {
  const g = project.graphics.find(x => x.kind === kind);
  const picked = useEditor(s => !!g && s.graphic === g.id);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => { if (picked) row.current?.scrollIntoView({ block: 'nearest' }); }, [picked]);
  const { out } = projectDurations(project);
  const whole = !!g && g.startOut <= 0.001 && g.endOut >= out - 0.001;
  return (
    <div
      ref={row} className={`ve-opt ve-opt--g${picked ? ' is-sel' : ''}`} data-kind={kind}
      onClick={e => { if (g && !(e.target as Element).closest('button, input')) { pickGraphic(g.id); showGraphic(project, g); } }}
    >
      <span className="ve-opt-ic ve-opt-ic--mint"><Icon name={icon} size={18} /></span>
      <div className="ve-opt-t"><b>{GRAPHIC_NAMES[kind]}</b><small className="ve-num">{line(g ? whenOf(g, out) : null, whole)}</small></div>
      <span className="ve-sp" />
      {g && children?.(g)}
      <Switch on={!!g} label={GRAPHIC_NAMES[kind]} onChange={on => switchGraphic(kind, on)} />
    </div>
  );
}

export function GraphicsBench({ project, step }: { project: Project; step: StepView }) {
  const n = new Set(project.graphics.map(g => g.kind)).size;
  return (
    <div className="ve-b" data-b="graphics">
      <div className="ve-bh">
        <div className="ve-eyebrow">Step 4 · Graphics <Who state={step.state} /></div>
        <h2 className="ve-h">{n ? `${n} graphic${n === 1 ? '' : 's'} added` : 'No graphics'}</h2>
        <p className="ve-hs">From your brand kit. Drag them on the timeline to move them.</p>
      </div>
      <div className="ve-bb">
        <div className="ve-sec">
          <Row project={project} kind="intro" icon="film" line={when => (when ? `${when} · logo and the video’s title` : 'Logo and the video’s title')}>
            {g => (
              <>
                <Field value={g.text ?? ''} label="Intro title" tidy={trimmed} onType={text => edit(g.id, { text: text.trim() })} />
                <button className="ve-btn ve-btn--s" onClick={() => { pickGraphic(g.id); showGraphic(project, g); }}>Show</button>
              </>
            )}
          </Row>
          <Row project={project} kind="title" icon="type" line={when => when ?? 'Who is speaking, and their role'}>
            {g => <Field value={titleLine(g)} label="Name title text" tidy={asTitle} onType={text => edit(g.id, titleParts(text))} />}
          </Row>
          <Row project={project} kind="logo" icon="flower" line={(when, whole) => (when && !whole ? when : 'On screen for the whole video')}>
            {g => (
              <>
                <LogoChoice />
                <div className="ve-corner" role="group" aria-label="Logo corner">
                  {CORNERS.map(c => (
                    <button key={c.id} aria-label={c.label} title={c.label} aria-pressed={(g.position ?? 'top-right') === c.id} onClick={() => { pickGraphic(g.id); edit(g.id, { position: c.id }, `Logo: ${c.label.toLowerCase()}`); }} />
                  ))}
                </div>
              </>
            )}
          </Row>
        </div>
      </div>
    </div>
  );
}
