import { Fragment, useMemo, type CSSProperties } from 'react';
import { captionGroups, type CaptionLayout, type CaptionLine, type Captions, type StepKey, type Word } from '@bmv/shared';
import { CAPTION_STYLE_IDS } from '../lib/captionStyles';
import { useTime } from '../player/player';

function lineAt(lines: CaptionLine[], t: number, showNext: boolean): number {
  const i = lines.findIndex(l => t >= l.start && t < l.end);
  if (i >= 0 || !showNext) return i;
  const next = lines.findIndex(l => l.start >= t);
  return next >= 0 ? next : lines.length - 1;
}

/** Which word of the line is being said. Lines typed by hand no longer match the speech word for word, so time is shared out evenly. */
function spokenIndex(line: CaptionLine, shown: string[], words: Map<string, Word>, t: number): number {
  if (!line.edited && shown.length === line.wordIds.length) {
    let k = 0;
    line.wordIds.forEach((id, i) => { if ((words.get(id)?.start ?? Infinity) <= t) k = i; });
    return k;
  }
  const part = (t - line.start) / Math.max(0.001, line.end - line.start);
  return Math.min(shown.length - 1, Math.max(0, Math.floor(part * shown.length)));
}

/** The shared layout as the CSS variables the caption's rules read (editor.css). */
export const captionVars = (l: CaptionLayout): CSSProperties => ({
  '--cap-size': +(l.clean * 100).toFixed(4), '--cap-pop': +(l.pop * 100).toFixed(4), '--cap-bottom': `${+(l.bottom * 100).toFixed(4)}%`, '--cap-side': `${+(l.side * 100).toFixed(4)}%`,
} as CSSProperties);

/**
 * The caption drawn over the video. Sized in container units, so it scales with the preview.
 * `layout` is the shared rule for size and place (`captionLayout`), the same one the export writes its captions with.
 */
export function CaptionOverlay({ captions, words, step, layout }: { captions: Captions; words: Word[]; step: StepKey; layout: CaptionLayout }) {
  const byId = useMemo(() => new Map(words.map(w => [w.id, w] as const)), [words]);
  const whole = captions.style === 'clean-line';
  // One string per frame that only changes when the picture should: "line:word".
  const at = useTime(t => {
    const i = lineAt(captions.lines, t, step === 'captions');
    const line = captions.lines[i];
    if (!line) return '';
    return whole ? `${i}` : `${i}:${spokenIndex(line, line.text.split(/\s+/), byId, t)}`;
  });
  if (!at) return null;
  const [i, k] = at.split(':').map(Number) as [number, number | undefined];
  const line = captions.lines[i];
  if (!line) return null;
  const shown = line.text.split(/\s+/);
  // Which words are up together is the shared rule (`captionGroups`), the same one the finished file is written with.
  const group = k === undefined ? [] : captionGroups(shown, captions.style).find(g => g.includes(k)) ?? [];
  return (
    <div className="ve-cap" data-style={CAPTION_STYLE_IDS.indexOf(captions.style)} style={captionVars(layout)}>
      <span>
        {k === undefined ? line.text : group.map((at, j) => (
          <Fragment key={at}>{j > 0 && ' '}{at === k ? <u>{shown[at]}</u> : shown[at]}</Fragment>
        ))}
      </span>
    </div>
  );
}
