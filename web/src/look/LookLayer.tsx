import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { resolveLook, type Project } from '@bmv/shared';
import { api } from '../api';
import { Icon } from '../components/Icon';
import { amend, setSplit, useEditor } from '../state/editor';
import { useLibrary } from '../state/library';
import { measureVideo } from './correction';
import { cssLook } from './cssLook';
import { LookRenderer } from './renderer';

declare global {
  interface Window { __bmvLook?: { mode: 'webgl' | 'css'; read(x: number, y: number, before?: boolean): [number, number, number]; drawn(): number; lastDrawMs(): number; relayed(): boolean } }
}

/** For the checks: `localStorage['bmv:nogl'] = '1'` behaves like a browser without WebGL. */
const noWebGL = () => { try { return localStorage.getItem('bmv:nogl') === '1'; } catch { return false; } };

/** Measures the correction the first time a video needs it, and keeps the numbers in the document for the export. */
function useCorrection(project: Project): void {
  const { correct, correction } = project.look;
  const proxy = project.media?.proxy;
  const id = project.id;
  const latest = useRef(project);
  latest.current = project;
  useEffect(() => {
    if (!correct || correction || !proxy) return;
    let live = true;
    void measureVideo(api.mediaUrl(proxy), latest.current).then(found => {
      if (!live || !found) return;
      amend(p => (p.id === id && p.look.correct && !p.look.correction ? { ...p, look: { ...p.look, correction: found }, updatedAt: new Date().toISOString() } : p));
    });
    return () => { live = false; };
  }, [correct, correction, proxy, id]);
}

/**
 * The look on the video: a canvas over the video element that draws each frame through the look,
 * and, on the Colour step, the before-and-after line. Without WebGL the look is CSS filters on the video itself.
 */
export function LookLayer({ project, video, comparing }: { project: Project; video: RefObject<HTMLVideoElement | null>; comparing: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<LookRenderer | null>(null);
  const css = useRef(false);
  const looks = useLibrary(s => s.looks);
  const split = useEditor(s => s.split);
  const params = useMemo(() => resolveLook(project.look, looks), [project.look, looks]);
  const line = comparing ? split : 0;
  useCorrection(project);

  useEffect(() => {
    const el = canvas.current!, v = video.current!;
    const shown = (on: boolean) => { if (el.hasAttribute('data-on') !== on) el.toggleAttribute('data-on', on); };
    try {
      if (noWebGL()) throw new Error('WebGL switched off');
      renderer.current = new LookRenderer(el, v, shown);
      window.__bmvLook = { mode: 'webgl', read: (x, y, before) => renderer.current?.read(x, y, before) ?? [0, 0, 0], drawn: () => renderer.current?.drawn ?? 0, lastDrawMs: () => renderer.current?.lastDrawMs ?? 0, relayed: () => renderer.current?.relayed ?? false };
    } catch {
      css.current = true;
      window.__bmvLook = { mode: 'css', read: () => [0, 0, 0], drawn: () => 0, lastDrawMs: () => 0, relayed: () => false };
    }
    return () => { renderer.current?.stop(); renderer.current = null; v.style.filter = ''; delete window.__bmvLook; };
  }, [video]);

  useEffect(() => {
    renderer.current?.set(params, line);
    if (!css.current) return;
    // No WebGL: filters on the video, and for "Before" the plain frame drawn over its left part.
    const el = canvas.current!, v = video.current!;
    v.style.filter = cssLook(params);
    el.toggleAttribute('data-on', line > 0);
    el.style.clipPath = line > 0 ? `inset(0 ${(1 - line) * 100}% 0 0)` : '';
    if (!line) return;
    const ctx = el.getContext('2d');
    let frame = 0;
    const paint = () => {
      frame = requestAnimationFrame(paint);
      if (!ctx || v.readyState < 2) return;
      if (el.width !== v.videoWidth) { el.width = v.videoWidth; el.height = v.videoHeight; }
      ctx.drawImage(v, 0, 0, el.width, el.height);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [params, line, video]);

  const drag = (e: ReactPointerEvent) => {
    e.preventDefault();
    const frame = canvas.current!.parentElement!;
    const move = (m: PointerEvent) => { const r = frame.getBoundingClientRect(); setSplit((m.clientX - r.left) / r.width); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };

  return (
    <>
      <canvas ref={canvas} className="ve-lookc" aria-hidden="true" />
      {comparing && (
        <>
          <span className="ve-ba ve-ba--b">Before</span><span className="ve-ba ve-ba--a">After</span>
          <div
            className="ve-split" style={{ left: `${split * 100}%` }} role="slider" tabIndex={0} aria-label="Before and after"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(split * 100)} aria-valuetext={`Before on the left ${Math.round(split * 100)} percent of the video`}
            onPointerDown={drag}
            onKeyDown={e => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              setSplit(split + (e.key === 'ArrowLeft' ? -0.05 : 0.05));
            }}
          ><i><Icon name="lr" size={16} /></i></div>
        </>
      )}
    </>
  );
}
