import { describe, expect, it } from 'vitest';
import { CAPTION_LIMITS, makeCaptionLines } from './captions';
import { emptyProject } from './defaults';
import { cutWords } from './edit';
import type { Project, Word } from './model';

function projectOf(text: string, gapAfter: Record<number, number> = {}): Project {
  let t = 0;
  const words: Word[] = text.split(' ').map((w, i) => {
    const start = t;
    t += 0.3;
    const word: Word = { id: `w${i}`, text: w, start, end: t - 0.05, kind: 'word', para: 0 };
    t += gapAfter[i] ?? 0;
    return word;
  });
  const p = emptyProject('p', 't');
  return { ...p, media: { duration: t } as Project['media'], transcript: { engine: 'test', language: 'en', words, silences: [] } };
}

describe('makeCaptionLines', () => {
  const text = 'The reason is simple. You are writing for everyone, so nobody feels it is for them and nobody ever writes back to you at all.';

  it('keeps every line inside the limits and uses every kept word once', () => {
    const p = projectOf(text);
    const lines = makeCaptionLines(p);
    expect(lines.flatMap(l => l.wordIds)).toEqual(p.transcript!.words.map(w => w.id));
    for (const l of lines) {
      expect(l.text.length).toBeLessThanOrEqual(CAPTION_LIMITS.maxChars);
      expect(l.end - l.start).toBeLessThanOrEqual(CAPTION_LIMITS.maxSeconds);
      expect(l.end).toBeGreaterThan(l.start);
    }
  });

  it('starts a new line after a sentence and prefers to break at a comma', () => {
    const lines = makeCaptionLines(projectOf(text));
    expect(lines[0]!.text).toBe('The reason is simple.');
    expect(lines[1]!.text).toBe('You are writing for everyone,');
  });

  it('starts a new line after a long pause', () => {
    const lines = makeCaptionLines(projectOf('one two three four', { 1: 1.5 }));
    expect(lines.map(l => l.text)).toEqual(['one two', 'three four']);
  });

  it('leaves out cut words', () => {
    const p = projectOf('So um this works');
    const lines = makeCaptionLines(cutWords(p, ['w1']));
    expect(lines.map(l => l.text)).toEqual(['So this works']);
  });

  it('keeps the text of a line typed by hand while one of its words is kept', () => {
    const p = projectOf('one two three. four five six.');
    const first = makeCaptionLines(p);
    const typed: Project = { ...p, captions: { ...p.captions, lines: [{ ...first[0]!, text: 'ONE TO THREE', edited: true }, first[1]!] } };
    const again = makeCaptionLines(cutWords(typed, ['w0']));
    expect(again[0]).toMatchObject({ text: 'ONE TO THREE', edited: true, wordIds: ['w1', 'w2'], id: 'cap_w1' });
    expect(again[1]!.text).toBe('four five six.');
    expect(makeCaptionLines(cutWords(typed, ['w0', 'w1', 'w2'])).map(l => l.text)).toEqual(['four five six.']);
  });

  it('returns nothing without a transcript', () => {
    expect(makeCaptionLines(emptyProject('p', 't'))).toEqual([]);
  });
});
