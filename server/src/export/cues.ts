import { removedWordIds, sourceToOut, type Project } from '@bmv/shared';

/** A word on screen, in OUTPUT time. */
export interface CueWord { text: string; start: number; end: number }

/** One caption on screen, in OUTPUT time. */
export interface Cue { start: number; end: number; words: CueWord[] }

/** A caption stays up this long after its last word, unless the next one is due. */
const LINGER = 0.2;

/** The caption lines of the document as they fall in the finished video: cut words gone, times moved. */
export function captionCues(p: Project): Cue[] {
  const duration = p.media?.duration ?? 0;
  const words = p.transcript?.words ?? [];
  const byId = new Map(words.map(w => [w.id, w] as const));
  const gone = removedWordIds(words, p.cuts, duration);
  const out = (t: number) => sourceToOut(t, p.cuts, duration);

  const cues: Cue[] = [];
  for (const line of p.captions.lines) {
    const kept = line.wordIds.map(id => byId.get(id)).filter(w => w !== undefined && !gone.has(w.id)).map(w => w!);
    const first = kept[0], last = kept[kept.length - 1];
    if (!first || !last) continue;
    const start = out(first.start), end = out(last.end);
    const typed = line.edited ? line.text.split(/\s+/).filter(Boolean) : [];
    const each = (end - start) / Math.max(1, typed.length);
    cues.push({
      start, end,
      words: line.edited
        ? typed.map((text, i) => ({ text, start: start + i * each, end: start + (i + 1) * each }))
        : kept.map(w => ({ text: w.text, start: out(w.start), end: out(w.end) })),
    });
  }
  cues.sort((a, b) => a.start - b.start);
  return cues
    .map((c, i) => ({ ...c, end: Math.min(cues[i + 1]?.start ?? Infinity, c.end + LINGER) }))
    .filter(c => c.words.length && c.end - c.start > 0.05);
}
