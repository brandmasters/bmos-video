import { Fragment, useMemo } from 'react';
import type { CaptionLine, Captions, StepKey, Word } from '@bmv/shared';
import { CAPTION_STYLE_IDS } from '../lib/captionStyles';
import { useTime } from '../player/player';

/** How many words show at once in the two styles that light up the spoken word. */
const CHUNK = { 'clean-line': Infinity, 'word-by-word': 7, 'bold-pop': 4 } as const;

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

/** The caption drawn over the video. Sized in container units, so it scales with the preview. */
export function CaptionOverlay({ captions, words, step }: { captions: Captions; words: Word[]; step: StepKey }) {
  const byId = useMemo(() => new Map(words.map(w => [w.id, w] as const)), [words]);
  const chunk = CHUNK[captions.style];
  // One string per frame that only changes when the picture should: "line:word".
  const at = useTime(t => {
    const i = lineAt(captions.lines, t, step === 'captions');
    const line = captions.lines[i];
    if (!line) return '';
    return chunk === Infinity ? `${i}` : `${i}:${spokenIndex(line, line.text.split(/\s+/), byId, t)}`;
  });
  if (!at) return null;
  const [i, k] = at.split(':').map(Number) as [number, number | undefined];
  const line = captions.lines[i];
  if (!line) return null;
  const shown = line.text.split(/\s+/);
  const from = k === undefined ? 0 : Math.floor(k / chunk) * chunk;
  return (
    <div className="ve-cap" data-style={CAPTION_STYLE_IDS.indexOf(captions.style)}>
      <span>
        {k === undefined ? line.text : shown.slice(from, from + chunk).map((w, j) => (
          <Fragment key={j}>{j > 0 && ' '}{j + from === k ? <u>{w}</u> : w}</Fragment>
        ))}
      </span>
    </div>
  );
}
