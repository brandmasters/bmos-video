import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cutRange, removeCut, type Cut, type Project, type Range } from '@bmv/shared';
import { api } from '../../api';
import { selectedWordIds } from '../../lib/words';
import { player } from '../../player/player';
import { apply, setStretch, useEditor } from '../../state/editor';
import { removedStretches, restoreStretch, segments } from '../actions';
import { onScreen, snapPoints, snapTo, type View } from './geometry';

const HEIGHT = 40;
const FILM = 26;
const OVERSCAN = 300;
const SNAP_PX = 8;
const SHORTEST = 0.2;
const TINY_PX = 4;

interface Waveform { perSecond: number; peaks: number[] }
type Side = 'l' | 'r';
interface Trim { seg: Range; side: Side; t: number; cut: Cut | null }

function useSprite(url: string): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    const el = new Image();
    el.onload = () => setImg(el);
    el.src = url;
    return () => { el.onload = null; };
  }, [url]);
  return img;
}

function useWaveform(url: string): Waveform | null {
  const [wave, setWave] = useState<Waveform | null>(null);
  useEffect(() => {
    let live = true;
    fetch(url).then(r => r.json() as Promise<Waveform>).then(w => { if (live) setWave(w); }).catch(() => { /* the track shows thumbnails only */ });
    return () => { live = false; };
  }, [url]);
  return wave;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** The lone trim cut that touches this edge, if there is one: dragging the edge adjusts that cut instead of adding another. */
function trimCutAt(p: Project, removed: Range[], edge: number, side: Side): Cut | null {
  const r = removed.find(x => Math.abs((side === 'l' ? x.end : x.start) - edge) < 0.002);
  if (!r) return null;
  const inside = p.cuts.filter(c => c.start < r.end - 0.001 && c.end > r.start + 0.001);
  return inside.length === 1 && inside[0]!.reason === 'trim' ? inside[0]! : null;
}

function commitTrim(trim: Trim): void {
  const { seg, side, t, cut } = trim;
  const edge = side === 'l' ? seg.start : seg.end;
  const moved = Math.abs(t - edge);
  if (moved < 0.02) return;
  const inward = side === 'l' ? t > edge : t < edge;
  const say = `${moved < 10 ? moved.toFixed(1) : Math.round(moved)}s ${inward ? 'trimmed' : 'put back'}`;
  apply(p => {
    const base = cut ? removeCut(p, cut.id) : p;
    const start = side === 'l' ? (cut ? cut.start : seg.start) : t;
    const end = side === 'l' ? t : (cut ? cut.end : seg.end);
    return cutRange(base, start, end, 'trim');
  }, say);
}

interface Props { project: Project; view: View; snap: boolean; timeAt(clientX: number): number }

/** The video track: thumbnails and sound drawn on a canvas for what is in view, with the pieces and cuts as real elements on top. */
export function VideoTrack({ project, view, snap, timeAt }: Props) {
  const media = project.media!;
  const { pps } = view;
  const sel = useEditor(s => s.sel);
  const stretch = useEditor(s => s.stretch);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sprite = useSprite(api.mediaUrl(media.thumbs));
  const wave = useWaveform(api.mediaUrl(media.waveform));
  const [trim, setTrim] = useState<Trim | null>(null);
  const [snapLine, setSnapLine] = useState<number | null>(null);

  const segs = useMemo(() => segments(project), [project]);
  const removed = useMemo(() => removedStretches(project), [project]);
  const points = useMemo(() => snapPoints(project), [project]);

  const total = media.duration * pps;
  const canvasW = Math.min(total, view.span + OVERSCAN * 2);
  const canvasLeft = Math.max(0, Math.min(view.left - OVERSCAN, total - canvasW));

  /** Left and right pixel of a piece. Pieces that meet at a split are pulled 1.5px apart so the split shows. */
  const edges = (i: number): [number, number] => {
    const s = segs[i]!, before = segs[i - 1], after = segs[i + 1];
    return [s.start * pps + (before && before.end === s.start ? 1.5 : 0), s.end * pps - (after && after.start === s.end ? 1.5 : 0)];
  };

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(canvasW * dpr);
    el.height = HEIGHT * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasW, HEIGHT);
    const tint = css('--blue-soft'), bar = css('--blue'), red = css('--red');
    const tileW = FILM * (media.thumbW / media.thumbH);
    // The sprite's last row may have empty slots, so never read past the last real picture.
    const tiles = sprite ? Math.min(Math.floor(sprite.naturalHeight / media.thumbH) * media.thumbCols, Math.ceil(media.duration / media.thumbEvery)) : 0;

    segs.forEach((s, i) => {
      if (!onScreen(view, s.start, s.end)) return;
      const [l, r] = edges(i);
      const x0 = Math.max(l, canvasLeft), x1 = Math.min(r, canvasLeft + canvasW);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(l - canvasLeft, 0, r - l, HEIGHT, 6);
      ctx.clip();
      ctx.fillStyle = tint;
      ctx.fillRect(x0 - canvasLeft, 0, x1 - x0, HEIGHT);
      if (sprite && tiles > 0) {
        for (let k = Math.floor(x0 / tileW); k * tileW < x1; k++) {
          const n = Math.min(tiles - 1, Math.floor(((k + 0.5) * tileW) / pps / media.thumbEvery));
          ctx.drawImage(sprite, (n % media.thumbCols) * media.thumbW, Math.floor(n / media.thumbCols) * media.thumbH, media.thumbW, media.thumbH, k * tileW - canvasLeft, 0, tileW, FILM);
        }
      }
      if (wave) {
        ctx.fillStyle = bar;
        const room = HEIGHT - FILM - 3;
        for (let x = Math.floor(x0); x < x1; x += 2) {
          const a = Math.floor((x / pps) * wave.perSecond), b = Math.max(a + 1, Math.floor(((x + 2) / pps) * wave.perSecond));
          let peak = 0;
          for (let j = a; j < b; j += Math.max(1, Math.floor((b - a) / 24))) peak = Math.max(peak, wave.peaks[j] ?? 0);
          const h = Math.max(1, peak * room);
          ctx.fillRect(x - canvasLeft, HEIGHT - 2 - h, 1.25, h);
        }
      }
      ctx.restore();
    });
    // Cuts too thin to click at this zoom are still marked.
    ctx.fillStyle = red;
    for (const c of removed) {
      const w = (c.end - c.start) * pps;
      if (w < TINY_PX && onScreen(view, c.start, c.end)) ctx.fillRect(c.start * pps - canvasLeft, 4, Math.max(1, w), HEIGHT - 8);
    }
  });

  const snapped = (t: number): number => {
    const hit = snap ? snapTo(t, points, player.t, SNAP_PX / pps) : null;
    setSnapLine(hit);
    return hit ?? t;
  };

  /** Follows the pointer until it is let go. */
  const follow = (onMove: (e: PointerEvent) => void, onUp: () => void) => {
    const up = () => { removeEventListener('pointermove', onMove); removeEventListener('pointerup', up); setSnapLine(null); onUp(); };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', up);
  };

  // Press on a piece: a click moves the playhead; a drag chooses a stretch of it.
  const pressPiece = (e: ReactPointerEvent, seg: Range) => {
    if (e.button !== 0) return;
    const x0 = e.clientX, t0 = timeAt(x0);
    let dragged = false;
    follow(m => {
      if (!dragged && Math.abs(m.clientX - x0) < 4) return;
      dragged = true;
      const t1 = Math.min(seg.end, Math.max(seg.start, snapped(timeAt(m.clientX))));
      setStretch(Math.abs(t1 - t0) > 0.02 ? { start: Math.min(t0, t1), end: Math.max(t0, t1) } : null);
    }, () => {
      if (dragged) return;
      player.pause();
      player.seek(t0);
      setStretch(null);
    });
  };

  const pressEdge = (e: ReactPointerEvent, seg: Range, side: Side) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const cut = trimCutAt(project, removed, side === 'l' ? seg.start : seg.end, side);
    const lo = side === 'l' ? (cut ? cut.start : seg.start) : seg.start + SHORTEST;
    const hi = side === 'l' ? seg.end - SHORTEST : (cut ? cut.end : seg.end);
    let latest: Trim = { seg, side, cut, t: side === 'l' ? seg.start : seg.end };
    setTrim(latest);
    follow(m => {
      latest = { ...latest, t: Math.min(hi, Math.max(lo, snapped(timeAt(m.clientX)))) };
      setTrim(latest);
    }, () => { setTrim(null); commitTrim(latest); });
  };

  const picked = useMemo(() => {
    if (stretch) return stretch;
    const ids = new Set(selectedWordIds(project, sel));
    if (!ids.size) return null;
    const words = (project.transcript?.words ?? []).filter(w => ids.has(w.id));
    return { start: words[0]!.start, end: words[words.length - 1]!.end };
  }, [stretch, sel, project]);

  const ghost = trim && (() => {
    const edge = trim.side === 'l' ? trim.seg.start : trim.seg.end;
    const a = Math.min(edge, trim.t), b = Math.max(edge, trim.t);
    const inward = trim.side === 'l' ? trim.t > edge : trim.t < edge;
    return { left: a * pps, width: (b - a) * pps, inward };
  })();

  return (
    <div className="ve-tr ve-h40 ve-tr--v">
      <canvas ref={canvas} className="ve-film" style={{ left: canvasLeft, width: canvasW, height: HEIGHT }} aria-hidden="true" />
      {segs.map((s, i) => {
        if (!onScreen(view, s.start, s.end)) return null;
        const [l, r] = edges(i);
        return (
          <div
            key={`k${s.start}`} className="ve-clip ve-clip--v ve-piece" data-own style={{ left: l, width: r - l }}
            title="Click to move the playhead. Drag to choose a stretch. Double-click to choose the whole piece."
            onPointerDown={e => pressPiece(e, s)} onDoubleClick={() => setStretch(s)}
          >
            {r - l > 24 && <>
              <i className="ve-edge ve-edge--l" title="Drag to trim the start" onPointerDown={e => pressEdge(e, s, 'l')} />
              <i className="ve-edge ve-edge--r" title="Drag to trim the end" onPointerDown={e => pressEdge(e, s, 'r')} />
            </>}
          </div>
        );
      })}
      {removed.map(c => {
        const w = (c.end - c.start) * pps;
        if (w < TINY_PX || !onScreen(view, c.start, c.end)) return null;
        const retake = w > 64 && project.cuts.some(x => x.reason === 'retake' && x.start < c.end && x.end > c.start);
        return (
          <button
            key={`x${c.start}`} className="ve-clip ve-clip--x" data-own style={{ left: c.start * pps, width: w }}
            title={`Removed, ${(c.end - c.start).toFixed(1)}s. Click to put it back.`} aria-label={`Removed stretch, ${(c.end - c.start).toFixed(1)} seconds. Put it back.`}
            onClick={() => restoreStretch(c)}
          >{retake ? 'Retakes' : ''}</button>
        );
      })}
      {picked && <div className="ve-selr" style={{ left: picked.start * pps, width: Math.max(2, (picked.end - picked.start) * pps) }} />}
      {ghost && ghost.width > 0.5 && <div className={`ve-ghost${ghost.inward ? '' : ' ve-ghost--back'}`} style={{ left: ghost.left, width: ghost.width }} />}
      {snapLine !== null && <div className="ve-snapline" style={{ left: snapLine * pps }} />}
    </div>
  );
}
