import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { clock, projectDurations, type Project, type StepKey } from '@bmv/shared';
import { Icon } from '../../components/Icon';
import { Pill, Switch } from '../../components/parts';
import { player } from '../../player/player';
import { redoEdit, setZoom, toggleSnap, undoEdit, useEditor } from '../../state/editor';
import { cutSelection, selectionState, splitAtPlayhead } from '../actions';
import type { View } from './geometry';
import { GraphicsTrack } from './GraphicsTrack';
import { MusicTrack, SfxTrack } from './AudioTracks';
import { CaptionTrack, Ruler } from './tracks';
import { VideoTrack } from './VideoTrack';

/** Left and right padding of the scrolling area (see .ve-tlscroll). */
const PAD_L = 8, PAD = 20;
/** At full zoom one second is this wide. */
const MAX_PPS = 160;

function Bar({ project, zoom, maxZoom, onZoom }: { project: Project; zoom: number; maxZoom: number; onZoom(z: number): void }) {
  const snap = useEditor(s => s.snap);
  const sel = useEditor(s => s.sel);
  const stretch = useEditor(s => s.stretch);
  const canUndo = useEditor(s => !!s.history?.past.length);
  const canRedo = useEditor(s => !!s.history?.future.length);
  const canCut = selectionState(project, sel).live.length > 0 || !!stretch;
  return (
    <div className="ve-tlbar">
      <button className="ve-btn ve-btn--s ve-btn--bare" title="Split at the playhead (S)" onClick={splitAtPlayhead}><Icon name="split" />Split</button>
      <button className="ve-btn ve-btn--s ve-btn--bare" title="Cut what is selected (Delete)" disabled={!canCut} onClick={cutSelection}><Icon name="scissors" />Cut</button>
      <button className="ve-btn ve-btn--s ve-btn--bare" title="Undo (Cmd Z)" disabled={!canUndo} onClick={undoEdit}><Icon name="undo" />Undo</button>
      <button className="ve-btn ve-btn--s ve-btn--bare" title="Redo (Shift Cmd Z)" disabled={!canRedo} onClick={redoEdit}><Icon name="redo" />Redo</button>
      <hr />
      <label><Switch on={snap} label="Snap" onChange={toggleSnap} />Snap</label>
      <span className="ve-sp" />
      <Pill tone="green"><span className="ve-num">New length {clock(projectDurations(project).out)}</span></Pill>
      <hr />
      <button className="ve-btn ve-btn--s ve-btn--bare" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => onZoom(zoom / 2)}><Icon name="minus" /></button>
      <span className="ve-num ve-zoom">{zoom < 10 ? Math.round(zoom * 10) / 10 : Math.round(zoom)}×</span>
      <button className="ve-btn ve-btn--s ve-btn--bare" aria-label="Zoom in" disabled={zoom >= maxZoom} onClick={() => onZoom(zoom * 2)}><Icon name="plus" /></button>
    </div>
  );
}

/** The timeline along the bottom: ruler, playhead and five tracks. Only what is in view is drawn. */
export function Timeline({ project, step }: { project: Project; step: StepKey }) {
  const duration = project.media!.duration;
  const zoom = useEditor(s => s.zoom);
  const snap = useEditor(s => s.snap);
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const userScrolledAt = useRef(0);
  /** Where a zoom should hold still: this time stays under this screen pixel. */
  const hold = useRef<{ t: number; x: number } | null>(null);
  const [box, setBox] = useState({ w: 0, left: 0 });

  const fit = Math.max(1, box.w - PAD);
  const maxZoom = Math.max(4, Math.ceil((MAX_PPS * duration) / fit));
  const pps = (fit * zoom) / duration;
  const view: View = { pps, left: box.left - PAD_L, span: box.w, duration };

  const measure = useCallback(() => {
    const el = scroller.current!;
    setBox(b => (b.w === el.clientWidth && b.left === el.scrollLeft ? b : { w: el.clientWidth, left: el.scrollLeft }));
  }, []);

  useEffect(() => {
    const el = scroller.current!;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => { observer.disconnect(); el.removeEventListener('scroll', measure); };
  }, [measure]);

  const timeAt = useCallback((clientX: number) => {
    const x = clientX - inner.current!.getBoundingClientRect().left;
    return Math.min(duration, Math.max(0, x / pps));
  }, [duration, pps]);

  const zoomTo = useCallback((next: number, clientX?: number) => {
    const el = scroller.current!;
    const now = useEditor.getState().zoom;
    const z = Math.min(maxZoom, Math.max(1, next));
    if (z === now) return;
    const rect = el.getBoundingClientRect();
    const nowPps = (fit * now) / duration;
    const headX = player.t * nowPps + PAD_L - el.scrollLeft;
    const x = clientX !== undefined ? clientX - rect.left : headX >= 0 && headX <= el.clientWidth ? headX : el.clientWidth / 2;
    hold.current = { t: (x + el.scrollLeft - PAD_L) / nowPps, x };
    setZoom(z);
  }, [duration, fit, maxZoom]);

  useLayoutEffect(() => {
    if (!hold.current) return;
    scroller.current!.scrollLeft = hold.current.t * pps + PAD_L - hold.current.x;
    hold.current = null;
    // Read the new scroll position now, so the tracks are drawn in the same frame as the zoom.
    measure();
  }, [pps, measure]);

  // Cmd or Ctrl with the wheel, and a pinch on a trackpad, zoom around the pointer.
  useEffect(() => {
    const el = scroller.current!;
    let pinchFrom = 1;
    const wheel = (e: WheelEvent) => {
      userScrolledAt.current = performance.now();
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(useEditor.getState().zoom * Math.exp(-e.deltaY * 0.01), e.clientX);
    };
    const pinchStart = (e: Event) => { e.preventDefault(); pinchFrom = useEditor.getState().zoom; };
    const pinch = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number };
      zoomTo(pinchFrom * g.scale, g.clientX);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', pinchStart);
    el.addEventListener('gesturechange', pinch);
    return () => { el.removeEventListener('wheel', wheel); el.removeEventListener('gesturestart', pinchStart); el.removeEventListener('gesturechange', pinch); };
  }, [zoomTo]);

  // The playhead is moved straight on the page, and kept in view while the video plays.
  useEffect(() => {
    const place = () => {
      const el = head.current, sc = scroller.current;
      if (!el || !sc) return;
      const x = player.t * pps;
      el.style.left = `${x}px`;
      el.setAttribute('aria-valuenow', String(Math.round(player.t)));
      if (!player.playing || performance.now() - userScrolledAt.current < 1500) return;
      const seen = x + PAD_L - sc.scrollLeft;
      if (seen > sc.clientWidth - 48 || seen < 0) { sc.scrollLeft = x + PAD_L - 48; measure(); }
    };
    place();
    return player.subscribe(place);
  }, [pps, measure]);

  const scrub = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest('[data-own]')) return;
    e.preventDefault();
    player.pause();
    player.seek(timeAt(e.clientX));
    const move = (m: PointerEvent) => player.seek(timeAt(m.clientX));
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };

  return (
    <section className="ve-tl" aria-label="Timeline">
      <Bar project={project} zoom={zoom} maxZoom={maxZoom} onZoom={zoomTo} />
      <div className="ve-tlbody">
        <div className="ve-tlnames">
          <div className="ve-h40"><i style={{ background: 'var(--blue)' }} />Video</div>
          <div className="ve-h26"><i style={{ background: 'var(--pink)' }} />Captions</div>
          <div className="ve-h44"><i style={{ background: 'var(--mint)' }} />Graphics</div>
          <div className="ve-h28"><i style={{ background: 'var(--gold)' }} />Music</div>
          <div className="ve-h22"><i style={{ background: 'var(--violet)' }} />Sound effects</div>
        </div>
        <div className="ve-tlscroll" ref={scroller}>
          <div className="ve-tlin" ref={inner} style={{ width: fit * zoom }} onPointerDown={scrub}>
            <Ruler view={view} />
            {box.w > 0 && <VideoTrack project={project} view={view} snap={snap} timeAt={timeAt} />}
            <CaptionTrack lines={project.captions.lines} view={view} on={project.captions.on} />
            <GraphicsTrack project={project} view={view} snap={snap} onGraphicsStep={step === 'graphics'} timeAt={timeAt} />
            <MusicTrack project={project} view={view} snap={snap} onMusicStep={step === 'music'} timeAt={timeAt} />
            <SfxTrack project={project} view={view} snap={snap} onMusicStep={step === 'music'} timeAt={timeAt} />
            <div
              className="ve-ph" ref={head} role="slider" tabIndex={0} aria-label="Playhead" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={0}
              onKeyDown={e => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                player.pause();
                player.stepBy(e.key === 'ArrowLeft' ? -1 : 1);
              }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
