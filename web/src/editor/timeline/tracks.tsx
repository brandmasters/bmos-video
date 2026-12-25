import { clock, type CaptionLine } from '@bmv/shared';
import { onScreen, rulerStep, type View } from './geometry';

export function Ruler({ view }: { view: View }) {
  const step = rulerStep(view.pps);
  const first = Math.max(0, Math.floor((view.left - 80) / view.pps / step) * step);
  const last = Math.min(view.duration, (view.left + view.span + 80) / view.pps);
  const marks: number[] = [];
  for (let t = first; t <= last; t += step) marks.push(t);
  return (
    <div className="ve-ruler">
      {marks.map(t => <span key={t} style={{ left: t * view.pps }}>{clock(t)}</span>)}
    </div>
  );
}

export function CaptionTrack({ lines, view, on }: { lines: CaptionLine[]; view: View; on: boolean }) {
  return (
    <div className="ve-tr ve-h26 ve-tr--c">
      {on
        ? lines.filter(l => onScreen(view, l.start, l.end)).map(l => (
          <div key={l.id} className="ve-clip ve-clip--c" style={{ left: l.start * view.pps, width: Math.max(2, (l.end - l.start) * view.pps - 1) }} title={l.text}><span>{l.text}</span></div>
        ))
        : <span className="ve-tr-note">Captions are off</span>}
    </div>
  );
}

/** A track whose step arrives in the next stage. */
export function QuietTrack({ height, note }: { height: 44 | 28 | 22; note: string }) {
  return <div className={`ve-tr ve-h${height}`}><span className="ve-tr-note">{note}</span></div>;
}
