import type { Take, TakeGroup, Word } from '@bmv/shared';
import { HEARD_PAUSE, endsPhrase, endsSentence, norm, startsSentence } from './text';

/** A restart must repeat at least this many opening words. */
const ANCHOR = 3;
/** A restart must come within this many spoken words of the take before it. */
const WINDOW = 30;
/** Two sentences this alike (0..1) are the same sentence said twice. */
const ALIKE = 0.75;
/** A sentence that ends on one of these was dropped half way. */
const DANGLERS = new Set(['and', 'but', 'so', 'or', 'because', 'the', 'a', 'to', 'for', 'of', 'that']);
/** A restart in the middle of a sentence is believed only right after one of these. */
const JOINERS = new Set(['and', 'but', 'so', 'or', 'because']);

/** A spoken word that counts for matching: fillers are skipped. `i` is its place in the transcript. */
interface Token { i: number; t: string }

/** Length of the longest run of words two lists share in order, as a share of the longer list. */
export function similarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  let row = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j++) next.push(x === b[j - 1] ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!));
    row = next;
  }
  return row[b.length]! / Math.max(a.length, b.length);
}

class Script {
  readonly tokens: Token[];
  constructor(readonly words: Word[]) {
    this.tokens = words.map((w, i) => ({ i, t: norm(w.text) })).filter(tok => tok.t && words[tok.i]!.kind !== 'filler');
  }

  text(from: number, to: number): string[] { return this.tokens.slice(from, to).map(tok => tok.t); }

  /** True when token k is the first spoken word of a sentence. */
  startsSentence(k: number): boolean {
    const tok = this.tokens[k], prev = this.tokens[k - 1];
    if (!tok || !prev) return k === 0;
    for (let i = prev.i + 1; i <= tok.i; i++) if (startsSentence(this.words, i)) return true;
    return false;
  }

  /** True when a speaker could be starting again at token k: after a break, a filler, or a joining word left hanging. */
  couldRestart(k: number): boolean {
    if (this.startsSentence(k)) return true;
    const tok = this.tokens[k]!, word = this.words[tok.i]!, before = this.words[tok.i - 1]!;
    return before.kind === 'filler' || endsPhrase(before.text) || word.start - before.end >= HEARD_PAUSE || JOINERS.has(norm(before.text));
  }

  /** How many words in a row are the same from token a and from token b. */
  sameOpening(a: number, b: number): number {
    let n = 0;
    while (a + n < b && b + n < this.tokens.length && this.tokens[a + n]!.t === this.tokens[b + n]!.t) n++;
    return n;
  }

  /** The token after the end of the sentence that token k is in. */
  sentenceEnd(k: number): number {
    let e = k + 1;
    while (e < this.tokens.length && !this.startsSentence(e)) e++;
    return e;
  }

  /** The place in the transcript just after token k, taking along fillers that trail it in the same sentence. */
  wordAfter(k: number): number {
    let i = this.tokens[k]!.i + 1;
    while (i < this.words.length && this.words[i]!.kind === 'filler' && !startsSentence(this.words, i)) i++;
    return i;
  }

  /**
   * True when the speaker gave up on the words that end just before token b: they stop on a hanging word ("and", "the"),
   * or a filler follows, or they stop for a moment with no comma or full stop written.
   * A sentence that was finished, or a clause closed with a comma, was not given up on.
   */
  brokeOff(b: number): boolean {
    const last = this.tokens[b - 1]!, next = this.tokens[b]!;
    const word = this.words[last.i]!;
    if (DANGLERS.has(last.t)) return true;
    for (let i = last.i + 1; i < next.i; i++) if (this.words[i]!.kind === 'filler') return true;
    return !endsPhrase(word.text) && this.words[next.i]!.start - word.end >= HEARD_PAUSE;
  }

  /**
   * True when the words from token b say again what was started at token a.
   * Speakers often open two sentences the same way on purpose ("We have the ..., we have the ..."); that is not a retake.
   * So the same opening counts only when the first go was all opening, was given up on, or the two say nearly the same.
   */
  isRestart(a: number, b: number): boolean {
    const same = this.sameOpening(a, b);
    const first = this.text(a, b);
    if (same >= ANCHOR && this.couldRestart(b)) {
      if (same === first.length || this.brokeOff(b) || similarity(first, this.text(b, b + first.length)) >= ALIKE) return true;
    }
    const sentence = this.sentenceEnd(a);
    return sentence === b && first.length >= ANCHOR && similarity(first, this.text(b, this.sentenceEnd(b))) >= ALIKE;
  }
}

function describe(words: Word[], order: number, count: number): Pick<Take, 'score' | 'note'> {
  const spoken = words.filter(w => w.kind !== 'filler' && norm(w.text));
  const last = spoken[spoken.length - 1];
  const finished = !!last && endsSentence(last.text) && !DANGLERS.has(norm(last.text));
  const fillers = words.filter(w => w.kind === 'filler');
  const stumble = spoken.find((w, i) => i > 0 && norm(spoken[i - 1]!.text) === norm(w.text));
  const later = count > 1 ? 0.05 * (order / (count - 1)) : 0;
  const score = 0.6 + (finished ? 0.25 : -0.25) - Math.min(0.2, 0.08 * fillers.length) - (stumble ? 0.15 : 0) + later;
  const note = stumble ? `Stumbles on '${norm(stumble.text)}'`
    : !finished ? 'Trails off at the end'
    : fillers.length ? `Has a filler ('${norm(fillers[0]!.text)}')`
    : 'Clean and finished';
  return { score: Math.round(Math.min(1, Math.max(0, score)) * 100) / 100, note };
}

/**
 * Finds retakes: the same sentence started again, or said again nearly word for word, one after the other.
 * Each run of takes becomes one group, every take is scored, and the best one is marked as kept.
 * Nothing is cut here.
 */
export function findTakeGroups(words: Word[]): TakeGroup[] {
  const s = new Script(words);
  const groups: TakeGroup[] = [];
  let k = 0;
  while (k < s.tokens.length) {
    const starts = s.startsSentence(k) ? [k] : [];
    for (let cur = k, j = k + 1; starts.length && j <= cur + WINDOW && j < s.tokens.length; j++) {
      if (j - cur >= ANCHOR && s.isRestart(cur, j)) { starts.push(j); cur = j; }
    }
    if (starts.length < 2) { k++; continue; }

    const lastStart = starts[starts.length - 1]!;
    const repeated = Math.max(1, ...starts.slice(0, -1).map(a => s.sameOpening(a, lastStart)));
    const end = s.sentenceEnd(lastStart + repeated - 1);
    const bounds = [...starts.map(t => s.tokens[t]!.i), s.wordAfter(end - 1)];
    const takes: Take[] = starts.map((_, n) => {
      const part = words.slice(bounds[n]!, bounds[n + 1]!);
      return {
        id: `take_${part[0]!.id}`,
        start: part[0]!.start,
        end: part[part.length - 1]!.end,
        wordIds: part.map(w => w.id),
        ...describe(part, n, starts.length),
      };
    });
    const best = takes.reduce((a, b) => (b.score > a.score ? b : a));
    groups.push({ id: `tg_${takes[0]!.wordIds[0]}`, takes, keptTakeId: best.id });
    k = end;
  }
  return groups;
}
