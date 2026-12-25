import type { CaptionLine, CaptionStyleId, Project, Word } from './model';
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

/**
 * How big captions are drawn and where they sit, for one picture. The preview (CSS variables on the caption) and the
 * export (the captions file) both read this, so they cannot differ.
 *
 * `clean` and `pop` are the text size as a share of the picture's width (the boxed styles, and bold pop); `bottom` is how
 * far above the bottom edge the line sits and `side` the margin left and right, as shares of the height and the width.
 */
export interface CaptionLayout { clean: number; pop: number; bottom: number; side: number }

const CAPTION_LAYOUTS: Record<string, CaptionLayout> = {
  '16:9': { clean: 0.031, pop: 0.044, bottom: 0.07, side: 0.08 },
  '1:1': { clean: 0.042, pop: 0.06, bottom: 0.09, side: 0.08 },
  '9:16': { clean: 0.056, pop: 0.08, bottom: 0.15, side: 0.06 },
};

/**
 * `shape` is the shape being made ("16:9" | "1:1" | "9:16"). Without one the recording keeps its own frame, and the text
 * grows with how much narrower than wide that frame is (a phone video held upright), up to 1.7 and 1.9 times.
 */
export function captionLayout(shape: string | undefined, width: number, height: number): CaptionLayout {
  const known = shape ? CAPTION_LAYOUTS[shape] : undefined;
  if (known) return known;
  const wide = CAPTION_LAYOUTS['16:9']!;
  const narrow = width > 0 && height > 0 ? (16 / 9) / (width / height) : 1;
  return { ...wide, clean: wide.clean * Math.min(1.7, Math.max(1, narrow)), pop: wide.pop * Math.min(1.9, Math.max(1, narrow)) };
}

/**
 * Which words of a caption line are on screen together, as groups of word positions. One rule for the preview and the
 * finished file: Clean line shows the whole line; Word by word shows up to seven words at a time; Bold pop shows two or
 * three big words (never more than about sixteen letters).
 */
export function captionGroups(texts: string[], style: CaptionStyleId): number[][] {
  if (!texts.length) return [];
  if (style === 'clean-line') return [texts.map((_, i) => i)];
  const groups: number[][] = [[]];
  texts.forEach((text, i) => {
    const g = groups[groups.length - 1]!;
    const full = style === 'word-by-word'
      ? g.length >= 7
      : g.length >= 3 || (g.length > 0 && g.reduce((n, j) => n + texts[j]!.length + 1, 0) + text.length > 16);
    if (full) groups.push([i]); else g.push(i);
  });
  return groups;
}
