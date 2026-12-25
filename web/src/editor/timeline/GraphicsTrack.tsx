import { useMemo, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { outToSource, projectDurations, SHORTEST_GRAPHIC, sourceToOut, titleLine, type Graphic, type Project } from '@bmv/shared';
import { player } from '../../player/player';
import { useEditor } from '../../state/editor';
import { chooseGraphic, GRAPHIC_NAMES, moveGraphic, whenOf } from '../graphicActions';
import { snapPoints, snapTo, type View } from './geometry';

const SNAP_PX = 8;
type Grip = 'move' | 'start' | 'end';
interface Drag { id: string; startOut: number; endOut: number }

const label = (g: Graphic) => (g.kind === 'title' ? titleLine(g) || 'Name title' : g.kind === 'logo' ? 'Logo' : 'Intro');

interface Props { project: Project; view: View; snap: boolean; onGraphicsStep: boolean; timeAt(clientX: number): number }

/**
 * The Graphics track: the intro card and name title on the upper row, the logo on the lower one.
 * Graphics live in OUTPUT time; the timeline is drawn in source time, so every edge is converted on the way in and out.
 */
export function GraphicsTrack({ project, view, snap, onGraphicsStep, timeAt }: Props) {
  const { pps } = view;
  const { source, out } = projectDurations(project);
  const picked = useEditor(s => s.graphic);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const toSource = (tOut: number) => outToSource(Math.min(tOut, out), project.cuts, source);
  const toOut = (t: number) => sourceToOut(t, project.cuts, source);

  // Edges snap to words, cuts and splits, to the playhead, and to the other graphics.
  const points = useMemo(() => {
    const all = snapPoints(project);
    for (const g of project.graphics) all.push(outToSource(g.startOut, project.cuts, source), outToSource(Math.min(g.endOut, out), project.cuts, source));
    return all.sort((a, b) => a - b);
  }, [project, source, out]);

  const snapped = (t: number): number => {
    const hit = snap ? snapTo(t, points, player.t, SNAP_PX / pps) : null;
    setSnapLine(hit);
    return hit ?? t;
  };

  const press = (e: ReactPointerEvent, g: Graphic, grip: Grip) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX;
    const end0 = Math.min(g.endOut, out), length = end0 - g.startOut;
    const grabbed = timeAt(x0) - toSource(g.startOut);
    let latest: Drag | null = null;
    const move = (m: PointerEvent) => {
      if (!latest && Math.abs(m.clientX - x0) < 3) return;
      const t = timeAt(m.clientX);
      if (grip === 'move') {
        const start = Math.max(0, Math.min(out - length, toOut(snapped(t - grabbed))));
        latest = { id: g.id, startOut: start, endOut: start + length };
      } else if (grip === 'start') {
        latest = { id: g.id, startOut: Math.max(0, Math.min(end0 - SHORTEST_GRAPHIC, toOut(snapped(t)))), endOut: end0 };
      } else {
        latest = { id: g.id, startOut: g.startOut, endOut: Math.min(out, Math.max(g.startOut + SHORTEST_GRAPHIC, toOut(snapped(t)))) };
      }
      setDrag(latest);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      setSnapLine(null);
      setDrag(null);
      if (latest) moveGraphic(g, latest.startOut, latest.endOut);
      else chooseGraphic(project, g.id, onGraphicsStep);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };

  /** Arrow keys nudge the chosen graphic half a second; with Shift, a tenth. */
  const nudge = (e: KeyboardEvent, g: Graphic) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const by = (e.shiftKey ? 0.1 : 0.5) * (e.key === 'ArrowLeft' ? -1 : 1);
    const end0 = Math.min(g.endOut, out), length = end0 - g.startOut;
    const start = Math.max(0, Math.min(out - length, g.startOut + by));
    moveGraphic(g, start, start + length, `graphic-nudge-${g.id}`);
  };

  return (
    <div className="ve-tr ve-h44 ve-tr--g">
      {!project.graphics.length && <span className="ve-tr-note">No graphics yet</span>}
      {project.graphics.map(g => {
        const at = drag?.id === g.id ? drag : g;
        const left = toSource(at.startOut) * pps, right = toSource(Math.min(at.endOut, out)) * pps;
        const width = Math.max(4, right - left - 1);
        const text = label(g);
        const inside = width > text.length * 6.6 + 18;
        return (
          <div
            key={g.id} role="button" tabIndex={0} data-own data-drag data-graphic={g.id} data-kind={g.kind}
            className={`ve-clip ve-clip--g ve-gclip${g.kind === 'logo' ? ' ve-gclip--low' : ''}${inside ? ' is-in' : ''}${drag?.id === g.id ? ' is-drag' : ''}${picked === g.id ? ' is-sel' : ''}`}
            style={{ left, width }} aria-pressed={picked === g.id}
            aria-label={`${GRAPHIC_NAMES[g.kind]}, ${whenOf(at, out)}. Drag to move, drag an end to trim.`}
            title={`${GRAPHIC_NAMES[g.kind]}, ${whenOf(at, out)}. Drag to move, drag an end to trim.`}
            onPointerDown={e => press(e, g, 'move')} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chooseGraphic(project, g.id, onGraphicsStep); } else nudge(e, g); }}
          >
            <span>{text}</span>
            {width > 20 && <>
              <i className="ve-gedge ve-gedge--l" onPointerDown={e => press(e, g, 'start')} />
              <i className="ve-gedge ve-gedge--r" onPointerDown={e => press(e, g, 'end')} />
            </>}
          </div>
        );
      })}
      {snapLine !== null && <div className="ve-snapline ve-snapline--g" style={{ left: snapLine * pps }} />}
    </div>
  );
}
