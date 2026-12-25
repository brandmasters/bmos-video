import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { captionLayout, clock, cropPosition, exportShape, framingAxis, projectDurations, recordedShape, shapeName, shapeRatio, sourceToOut, type Project, type StepKey } from '@bmv/shared';
import { api } from '../api';
import { mixer } from '../audio/mixer';
import { Icon } from '../components/Icon';
import { player, usePlaying, useTime } from '../player/player';
import { LookLayer } from '../look/LookLayer';
import { apply, undoEdit, useEditor } from '../state/editor';
import { showToast } from '../state/toast';
import { CaptionOverlay } from './CaptionOverlay';
import { GraphicsOverlay } from './GraphicsOverlay';

function Counter({ project }: { project: Project }) {
  const { source, out } = projectDurations(project);
  const now = useTime(t => clock(Math.floor(sourceToOut(t, project.cuts, source))));
  return <div className="ve-time"><b>{now}</b> <span>/ {clock(out)}</span></div>;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Moves the kept part of the picture. Dragging by hand switches "Keep the face centred" off. */
function setCrop(axis: 'x' | 'y', value: number): void {
  const key = axis === 'x' ? 'cropX' : 'cropY';
  apply(p => ({ ...p, export: { ...p.export, [key]: Math.round(clamp01(value) * 1000) / 1000, followFace: false }, updatedAt: new Date().toISOString() }), undefined, 'export', 'crop');
}

/** Over the cropped video on the Export step: drag to choose what stays in the picture. A plain click still plays and pauses. */
function Framing({ project, axis }: { project: Project; axis: 'x' | 'y' }) {
  const at = cropPosition(project)[axis];
  const press = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.focus({ preventScroll: true });
    const frame = el.parentElement!.getBoundingClientRect();
    const pic = el.parentElement!.querySelector('.ve-pic')!.getBoundingClientRect();
    const slack = axis === 'x' ? pic.width - frame.width : pic.height - frame.height;
    const from = axis === 'x' ? e.clientX : e.clientY;
    let moved = false;
    const move = (m: PointerEvent) => {
      const d = (axis === 'x' ? m.clientX : m.clientY) - from;
      if (!moved && Math.abs(d) < 3) return;
      moved = true;
      el.toggleAttribute('data-dragging', true);
      if (slack > 0) setCrop(axis, at - d / slack);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      el.removeAttribute('data-dragging');
      if (moved) showToast('Framing changed', { label: 'Undo', run: undoEdit }); else player.toggle();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };
  const key = (e: KeyboardEvent) => {
    const by = axis === 'x' ? { ArrowLeft: -0.05, ArrowRight: 0.05 }[e.key] : { ArrowUp: -0.05, ArrowDown: 0.05 }[e.key];
    if (!by) return;
    e.preventDefault();
    setCrop(axis, at + by);
  };
  return (
    <div
      className="ve-cropdrag" data-axis={axis} role="slider" tabIndex={0} aria-label="Framing. Drag, or use the arrow keys, to choose what stays in the picture"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at * 100)} aria-orientation={axis === 'x' ? 'horizontal' : 'vertical'}
      aria-valuetext={at === 0.5 ? 'The middle of the picture' : `${Math.round(at * 100)} percent from the ${axis === 'x' ? 'left' : 'top'}`}
      onPointerDown={press} onKeyDown={key}
    />
  );
}

/** The video on its dark stage: the light copy, the caption over it, and the play controls. */
export function Stage({ project, step }: { project: Project; step: StepKey }) {
  const video = useRef<HTMLVideoElement>(null);
  const playing = usePlaying();
  const media = project.media!;
  const { source, removed } = projectDurations(project);
  // While the before-and-after line is up, captions and graphics step aside so the two halves can be compared.
  const comparing = useEditor(s => s.compare) && step === 'colour';
  // On the Export step the video is shown in the shape being made, cropped where the export will crop it.
  const shape = exportShape(project);
  const axis = step === 'export' ? framingAxis(project) : null;
  // Captions and graphics are laid out for the shape of the picture on screen: the one being made on the Export step,
  // the recording's own (the nearest of the three) everywhere else. The export lays them out by the same rule.
  const laid = step === 'export' ? shape : recordedShape(media);
  const crop = cropPosition(project);

  useEffect(() => player.attach(video.current!), []);
  useEffect(() => player.setCuts(project.cuts, source), [project.cuts, source]);
  // Music, sound effects and the cleaned voice follow the video.
  useEffect(() => mixer.mount(), []);
  useEffect(() => mixer.setProject(project), [project]);
  const listen = useEditor(s => s.listen);
  useEffect(() => mixer.setListen(listen), [listen]);

  const style = { '--ar': axis ? shapeRatio(shape) : media.width / media.height, '--src': media.width / media.height, '--cx': crop.x, '--cy': crop.y } as CSSProperties;
  return (
    <section className="ve-stage" aria-label="Video preview">
      <div className="ve-frame-w">
        <div className={`ve-frame${axis ? ' is-crop' : ''}`} data-axis={axis ?? undefined} data-shape={laid} style={style}>
          <div className="ve-pic">
            <video ref={video} className="ve-video" src={api.mediaUrl(media.proxy)} playsInline preload="auto" onClick={() => player.toggle()} />
            <LookLayer project={project} video={video} comparing={comparing} />
          </div>
          {axis && <Framing project={project} axis={axis} />}
          {/* Graphics first, captions over them: the finished file is put together in the same order. */}
          {!comparing && <GraphicsOverlay project={project} step={step} shape={laid} />}
          {!comparing && project.captions.on && <CaptionOverlay captions={project.captions} words={project.transcript?.words ?? []} step={step} layout={captionLayout(laid, media.width, media.height)} />}
        </div>
      </div>
      <div className="ve-ctl">
        <button className="ve-play" aria-label={playing ? 'Pause' : 'Play'} onClick={() => player.toggle()}><Icon name={playing ? 'pause' : 'play'} size={18} /></button>
        <Counter project={project} />
        {axis
          ? <em>{shapeName(shape)} · drag the picture to frame it</em>
          : removed >= 0.5 && <em className="ve-num">{clock(source)} before cuts</em>}
      </div>
    </section>
  );
}
