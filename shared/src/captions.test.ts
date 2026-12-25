import { describe, expect, it } from 'vitest';
import { CAPTION_LIMITS, captionGroups, captionLayout, makeCaptionLines } from './captions';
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

describe('captionLayout', () => {
  it('gives each shape the numbers of the approved design', () => {
    expect(captionLayout('16:9', 1920, 1080)).toEqual({ clean: 0.031, pop: 0.044, bottom: 0.07, side: 0.08 });
    expect(captionLayout('1:1', 1080, 1080)).toEqual({ clean: 0.042, pop: 0.06, bottom: 0.09, side: 0.08 });
    expect(captionLayout('9:16', 1080, 1920)).toEqual({ clean: 0.056, pop: 0.08, bottom: 0.15, side: 0.06 });
  });

  it('without a shape, grows the text with how narrow the picture is, up to a limit', () => {
    expect(captionLayout(undefined, 1920, 1080).clean).toBeCloseTo(0.031, 6);
    expect(captionLayout(undefined, 1440, 1080).clean).toBeCloseTo(0.031 * (16 / 9) / (4 / 3), 6);
    expect(captionLayout(undefined, 1080, 1920).clean).toBeCloseTo(0.031 * 1.7, 6);
    expect(captionLayout(undefined, 1080, 1920).pop).toBeCloseTo(0.044 * 1.9, 6);
  });
});

describe('captionGroups', () => {
  const line = 'do this for four weeks and watch writing back'.split(' ');
  it('shows the whole line in Clean line', () => {
    expect(captionGroups(line, 'clean-line')).toEqual([[0, 1, 2, 3, 4, 5, 6, 7, 8]]);
  });
  it('shows seven words at a time in Word by word', () => {
    expect(captionGroups(line, 'word-by-word')).toEqual([[0, 1, 2, 3, 4, 5, 6], [7, 8]]);
  });
  it('shows up to three short words at a time in Bold pop', () => {
    expect(captionGroups(line, 'bold-pop')).toEqual([[0, 1, 2], [3, 4, 5], [6, 7], [8]]);
    expect(captionGroups(['extraordinarily', 'long', 'words'], 'bold-pop')).toEqual([['extraordinarily'.length > 16 ? 0 : 0], [1, 2]]);
  });
  it('has nothing to show for an empty line', () => {
    expect(captionGroups([], 'bold-pop')).toEqual([]);
  });
});
