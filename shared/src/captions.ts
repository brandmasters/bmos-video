import type { CaptionLine, Project, Word } from './model';
import { removedWordIds } from './time';

export interface CaptionLimits {
  /** Most characters on one line. */
  maxChars: number;
  /** Longest a line stays on screen, in seconds. */
  maxSeconds: number;
  /** A pause this long between two kept words always starts a new line. */
  breakAtPause: number;
}

export const CAPTION_LIMITS: CaptionLimits = { maxChars: 42, maxSeconds: 3.5, breakAtPause: 0.8 };

const ENDS_SENTENCE = /[.?!…]["')\]]?$/;
const ENDS_PHRASE = /[,;:—–]["')\]]?$/;

function lineOf(words: Word[], text?: string): CaptionLine {
  const first = words[0]!, last = words[words.length - 1]!;
  return {
    id: `cap_${first.id}`,
    start: first.start,
    end: last.end,
    text: text ?? words.map(w => w.text).join(' '),
    wordIds: words.map(w => w.id),
    ...(text === undefined ? {} : { edited: true }),
  };
}

const lettersOf = (words: Word[]) => words.reduce((n, w) => n + w.text.length, 0) + Math.max(0, words.length - 1);

/** Where to end a line that has grown too long: after the last comma or full stop past the middle, else at the end. */
function breakPoint(run: Word[]): number {
  const half = lettersOf(run) * 0.4;
  for (let i = run.length - 2; i >= 0; i--) {
    if (lettersOf(run.slice(0, i + 1)) < half) break;
    if (ENDS_PHRASE.test(run[i]!.text) || ENDS_SENTENCE.test(run[i]!.text)) return i + 1;
  }
  return run.length;
}

/**
 * Lays the kept words out as caption lines: at most ~42 characters and ~3.5 seconds each,
 * broken at punctuation where possible. A sentence end, a new paragraph or a pause starts a new line.
 * Lines typed by hand keep their text for as long as one of their words is still in the video.
 * Pure: call it at import and again whenever the cuts change.
 */
export function makeCaptionLines(p: Project, limits: CaptionLimits = CAPTION_LIMITS): CaptionLine[] {
  const words = p.transcript?.words ?? [];
  if (!words.length) return [];
  const gone = removedWordIds(words, p.cuts, p.media?.duration ?? 0);
  const handMade = new Map<string, CaptionLine>();
  for (const line of p.captions.lines) if (line.edited) for (const id of line.wordIds) handMade.set(id, line);

  const lines: CaptionLine[] = [];
  let run: Word[] = [];
  let hand: { line: CaptionLine; words: Word[] } | null = null;
  const flush = () => { if (run.length) lines.push(lineOf(run)); run = []; };
  const flushHand = () => { if (hand) lines.push(lineOf(hand.words, hand.line.text)); hand = null; };

  for (const w of words) {
    if (gone.has(w.id)) continue;
    const mine = handMade.get(w.id);
    if (mine) {
      flush();
      if (hand && hand.line !== mine) flushHand();
      hand ??= { line: mine, words: [] };
      hand.words.push(w);
      continue;
    }
    flushHand();
    const prev = run[run.length - 1];
    if (prev && (ENDS_SENTENCE.test(prev.text) || prev.para !== w.para || w.start - prev.end > limits.breakAtPause)) flush();
    const first = run[0];
    if (first && (lettersOf(run) + 1 + w.text.length > limits.maxChars || w.end - first.start > limits.maxSeconds)) {
      const at = breakPoint(run);
      const rest = run.slice(at);
      run = run.slice(0, at);
      flush();
      run = rest;
    }
    run.push(w);
  }
  flush();
  flushHand();
  return lines;
}
