import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  audioFilePos, clipEnd, clock, duckEnvelope, envelopeAt, fadeAt, isRemoved, musicClip, outToSource, placeAudio, projectDurations, removedRanges, sfxClips,
  sourceToOut, speechRegionsOut, trimAudioStart, type AudioClip, type Project,
} from '@bmv/shared';
import { PEAKS_PER_SECOND, useTracks } from '../../audio/buffers';
import { player } from '../../player/player';
import { useEditor } from '../../state/editor';
import { chooseClip, moveClip, removeClip, whenOf } from '../audioActions';
import { snapPoints, snapTo, type View } from './geometry';

const SNAP_PX = 8;
type Grip = 'move' | 'start' | 'end';
interface Props { project: Project; view: View; snap: boolean; onMusicStep: boolean; timeAt(clientX: number): number }

/** Dragging on a track that lives in OUTPUT time while the timeline is drawn in source time. */
function useTrack({ project, view, snap, timeAt }: Props) {
  const { pps } = view;
  const { source, out } = projectDurations(project);
  const [drag, setDrag] = useState<AudioClip | null>(null);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const toSource = (tOut: number) => outToSource(Math.min(tOut, out), project.cuts, source);
  const toOut = (t: number) => sourceToOut(t, project.cuts, source);

  // Edges snap to words, cuts and splits, to the playhead, to the graphics and to the other sounds.
  const points = useMemo(() => {
    const all = snapPoints(project);
    for (const g of project.graphics) all.push(outToSource(g.startOut, project.cuts, source), outToSource(Math.min(g.endOut, out), project.cuts, source));
    for (const c of project.audio) all.push(outToSource(c.startOut, project.cuts, source));
    return all.sort((a, b) => a - b);
  }, [project, source, out]);

  const snapped = (t: number): number => {
    const hit = snap ? snapTo(t, points, player.t, SNAP_PX / pps) : null;
    setSnapLine(hit);
    return hit ?? t;
  };

  /** Starts a drag. While it runs, the clip is shown where the editing rule would really put it. */
  const press = (e: ReactPointerEvent, clip: AudioClip, grip: Grip, onClick: () => void) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX;
    const end0 = clipEnd(clip, out), length = end0 - clip.startOut;
    const grabbed = timeAt(x0) - toSource(clip.startOut);
    let latest: { startOut: number; endOut: number } | null = null;
    const move = (m: PointerEvent) => {
      if (!latest && Math.abs(m.clientX - x0) < 3) return;
      const t = timeAt(m.clientX);
      if (grip === 'move') { const start = toOut(snapped(t - grabbed)); latest = { startOut: start, endOut: start + length }; }
      else if (grip === 'start') latest = { startOut: toOut(snapped(t)), endOut: end0 };
      else latest = { startOut: clip.startOut, endOut: toOut(snapped(t)) };
      const next = grip === 'start' ? trimAudioStart(project, clip.id, latest.startOut) : placeAudio(project, clip.id, latest.startOut, latest.endOut);
      setDrag(next.audio.find(c => c.id === clip.id) ?? null);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      setSnapLine(null);
      setDrag(null);
      if (latest) moveClip(clip, grip, latest.startOut, latest.endOut);
      else onClick();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };

  /** Arrow keys nudge the clip half a second (with Shift, a tenth); Delete removes it. */
  const keys = (e: KeyboardEvent, clip: AudioClip, onClick: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); removeClip(clip); return; }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const by = (e.shiftKey ? 0.1 : 0.5) * (e.key === 'ArrowLeft' ? -1 : 1);
    const length = clipEnd(clip, out) - clip.startOut;
    const start = Math.max(0, Math.min(clip.kind === 'sfx' ? out : out - length, clip.startOut + by));
    moveClip(clip, 'move', start, start + length, `audio-nudge-${clip.id}`);
  };

  return { pps, out, source, drag, snapLine, toSource, toOut, press, keys };
}

/** The track's sound as bars: as tall as the file is loud there, and as low as the fades and the lowering under speech make it. */
function Wave({ project, clip, view, left, width }: { project: Project; clip: AudioClip; view: View; left: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const info = useTracks(s => (clip.file ? s[clip.file] : undefined));
  const peaks = info?.peaks ?? null;
  // Only the part on screen is drawn, so a long video at full zoom costs no more than a short one.
  const from = Math.max(0, Math.floor(view.left - 200 - left)), to = Math.min(width, Math.ceil(view.left + view.span + 200 - left));
  const duck = useMemo(() => duckEnvelope(speechRegionsOut(project)), [project.transcript, project.cuts]); // eslint-disable-line react-hooks/exhaustive-deps
  const { source, out } = projectDurations(project);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx || to <= from) return;
    const dpr = Math.min(2, devicePixelRatio || 1), h = 26;
    el.width = Math.round((to - from) * dpr);
    el.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, to - from, h);
    if (!peaks) return;
    ctx.fillStyle = getComputedStyle(el).getPropertyValue('--gold').trim() || '#F5B800';
    const removed = removedRanges(project.cuts, source);
    const held = { ...clip, duration: info?.duration || clip.duration };
    const STEP = 3;
    for (let x = Math.ceil(from / STEP) * STEP; x < to; x += STEP) {
      const t = (left + x + 1) / view.pps;
      if (isRemoved(t, t, removed)) continue;
      const tOut = sourceToOut(t, project.cuts, source);
      const pos = audioFilePos(held, tOut, out);
      if (pos === null) continue;
      const a = Math.floor(pos * PEAKS_PER_SECOND), b = Math.max(a + 1, Math.ceil((pos + STEP / view.pps) * PEAKS_PER_SECOND));
      let peak = 0;
      for (let i = a; i < b && i < peaks.length; i++) if (peaks[i]! > peak) peak = peaks[i]!;
      const level = fadeAt(clip, tOut, out) * (clip.duck ? envelopeAt(duck, tOut) : 1);
      const bar = Math.max(2, peak * level * (h - 6));
      ctx.fillRect(x - from, (h - bar) / 2, 2, bar);
    }
  }, [peaks, info?.duration, clip, project.cuts, source, out, duck, view.pps, left, from, to]);

  return <canvas ref={canvas} className="ve-wave" style={{ left: from, width: Math.max(0, to - from) }} aria-hidden="true" />;
}

/** The Music track: one clip with its real waveform. Drag it to move it, drag an end to trim it. */
export function MusicTrack(props: Props) {
  const { project, view, onMusicStep } = props;
  const track = useTrack(props);
  const picked = useEditor(s => s.clip);
  const music = musicClip(project);
  const missing = useTracks(s => (music?.file ? s[music.file]?.state === 'missing' : false));
  if (!music) return <div className="ve-tr ve-h28"><span className="ve-tr-note">No music yet</span></div>;
  const at = track.drag?.id === music.id ? track.drag : music;
  const left = track.toSource(at.startOut) * track.pps, right = track.toSource(clipEnd(at, track.out)) * track.pps;
  const width = Math.max(4, right - left - 1);
  const choose = () => chooseClip(project, music.id, onMusicStep);
  const say = `Music, ${music.name}, ${whenOf(at, track.out)}. Drag to move, drag an end to trim.`;
  return (
    <div className="ve-tr ve-h28 ve-tr--m">
      <div
        role="button" tabIndex={0} data-own data-drag data-audio={music.id} data-kind="music"
        className={`ve-clip ve-clip--m ve-aclip${track.drag ? ' is-drag' : ''}${picked === music.id ? ' is-sel' : ''}`}
        style={{ left, width }} aria-pressed={picked === music.id} aria-label={say} title={say}
        onPointerDown={e => track.press(e, music, 'move', choose)} onKeyDown={e => track.keys(e, music, choose)}
      >
        <Wave project={project} clip={at} view={view} left={left} width={width} />
        {width > 60 && <span className="ve-aclip-n">{music.name}{missing ? ' · not in this browser' : ''}</span>}
        {width > 20 && <>
          <i className="ve-aedge ve-aedge--l" data-edge="start" onPointerDown={e => track.press(e, music, 'start', choose)} />
          <i className="ve-aedge ve-aedge--r" data-edge="end" onPointerDown={e => track.press(e, music, 'end', choose)} />
        </>}
      </div>
      {track.snapLine !== null && <div className="ve-snapline ve-snapline--m" style={{ left: track.snapLine * track.pps }} />}
    </div>
  );
}

/** The Sound effects track: one small marker per effect. Drag to move, Delete to remove. */
export function SfxTrack(props: Props) {
  const { project, onMusicStep } = props;
  const track = useTrack(props);
  const picked = useEditor(s => s.clip);
  const effects = sfxClips(project);
  return (
    <div className="ve-tr ve-h22 ve-tr--s">
      {!effects.length && <span className="ve-tr-note">No sound effects yet</span>}
      {effects.map((c, i) => {
        const at = track.drag?.id === c.id ? track.drag : c;
        const left = track.toSource(at.startOut) * track.pps;
        const next = effects[i + 1];
        // The name sits beside the marker when the next one leaves room for it.
        const room = next ? track.toSource(next.startOut) * track.pps - left : Infinity;
        const choose = () => chooseClip(project, c.id, onMusicStep);
        const say = `${c.name}, sound effect at ${clock(at.startOut)}. Drag to move, Delete to remove.`;
        return (
          <div
            key={c.id} role="button" tabIndex={0} data-own data-drag data-audio={c.id} data-kind="sfx" data-sfx={c.sfx}
            className={`ve-clip ve-clip--s ve-sclip${track.drag?.id === c.id ? ' is-drag' : ''}${picked === c.id ? ' is-sel' : ''}`}
            style={{ left }} aria-pressed={picked === c.id} aria-label={say} title={say}
            onPointerDown={e => track.press(e, c, 'move', choose)} onKeyDown={e => track.keys(e, c, choose)}
          >
            {room > c.name.length * 6.6 + 30 && <span>{c.name}</span>}
          </div>
        );
      })}
      {track.snapLine !== null && <div className="ve-snapline ve-snapline--s" style={{ left: track.snapLine * track.pps }} />}
    </div>
  );
}
