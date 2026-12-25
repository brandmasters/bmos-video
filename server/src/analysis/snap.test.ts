import { describe, expect, it } from 'vitest';
import { levelAt, quietLevel, snapWords, type Envelope } from './snap';

/** A sound that is loud in the given stretches (seconds) and nearly silent elsewhere, measured 200 times a second. */
function envelope(seconds: number, loud: [number, number][]): Envelope {
  const levels = new Float32Array(seconds * 200).fill(0.002);
  for (const [from, to] of loud) levels.fill(0.2, Math.round(from * 200), Math.round(to * 200));
  return { perSecond: 200, levels };
}
const w = (text: string, start: number, end: number) => ({ text, start, end });

describe('word edges moved to quiet moments', () => {
  // Three words: "one" 1.00-1.40, a pause, "two" 2.00-2.30 running straight into "three" 2.34-2.80 with a 40 ms dip between.
  const env = envelope(4, [[1, 1.4], [2, 2.3], [2.34, 2.8]]);

  it('pulls an edge that sits inside a word out to the gap beside it', () => {
    // The engine heard "one" ending 60 ms early, and "two" starting 50 ms late: a cut there would clip both.
    const [one, two] = snapWords([w('one', 1.02, 1.34), w('two', 2.05, 2.3)], env);
    expect(levelAt(env, one!.end)).toBeLessThanOrEqual(quietLevel(env));
    expect(one!.end).toBeGreaterThanOrEqual(1.4);
    expect(one!.end).toBeLessThan(1.43);
    expect(two!.start).toBeLessThanOrEqual(2.0);
    expect(two!.start).toBeGreaterThan(1.97);
    expect(one!.start).toBeLessThanOrEqual(1.0);
  });

  it('gives words said in one breath one shared edge, in the dip between them', () => {
    const [, two, three] = snapWords([w('one', 1, 1.4), w('two', 2, 2.27), w('three', 2.27, 2.8)], env);
    expect(two!.end).toBe(three!.start);
    expect(two!.end).toBeGreaterThanOrEqual(2.3);
    expect(two!.end).toBeLessThanOrEqual(2.34);
  });

  it('leaves an edge that is already in a gap where it is, and never moves one further than 80 ms', () => {
    const [one, two] = snapWords([w('one', 0.9, 1.5), w('two', 1.9, 2.3)], env);
    expect([one!.start, one!.end, two!.start]).toEqual([0.9, 1.5, 1.9]);
    // 200 ms inside the word: too far to fix, so the quietest place within reach is taken and the rest is left alone.
    const [late] = snapWords([w('one', 1.2, 1.4)], env);
    expect(late!.start).toBeGreaterThanOrEqual(1.12);
  });

  it('keeps words in order and with some length, whatever the sound', () => {
    const noisy: Envelope = { perSecond: 200, levels: Float32Array.from({ length: 800 }, (_, i) => 0.05 + 0.04 * Math.sin(i * 1.7)) };
    const words = Array.from({ length: 30 }, (_, i) => w(`w${i}`, 0.2 + i * 0.12, 0.2 + i * 0.12 + 0.11));
    const out = snapWords(words, noisy);
    out.forEach((x, i) => {
      expect(x.end).toBeGreaterThan(x.start);
      if (i) expect(x.start).toBeGreaterThanOrEqual(out[i - 1]!.end);
      expect(Math.abs(x.start - words[i]!.start)).toBeLessThanOrEqual(0.081);
    });
    expect(snapWords(words, { perSecond: 200, levels: new Float32Array(0) })).toBe(words);
  });
});
