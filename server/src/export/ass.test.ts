import { describe, expect, it } from 'vitest';
import { buildAss } from './ass';
import type { Cue } from './cues';
import type { CaptionFont, CaptionFonts } from './fonts';

/** A stand-in font: every letter is half its size wide. */
const font = { family: 'Test', width: (text: string, px: number) => text.length * px * 0.5, assSize: (px: number) => px } as unknown as CaptionFont;
const fonts = { semibold: font, extrabold: font } as unknown as CaptionFonts;
const canvas = { width: 1920, height: 1080, shape: '16:9' };

const words = 'do this for four weeks and watch writing back'.split(' ');
const cue: Cue = { start: 10, end: 14.7, words: words.map((text, i) => ({ text, start: 10 + i * 0.5, end: 10.4 + i * 0.5 })) };
/** The text events of a captions file: when each is up, and its words without the styling. */
const texts = (ass: string) => ass.split('\n').filter(l => l.startsWith('Dialogue:') && !l.includes('\\p1'))
  .map(l => { const p = l.split(','); return { start: p[1]!, end: p[2]!, text: p.slice(9).join(',').replace(/\{[^}]*\}/g, '') }; });

describe('captions in the finished file show the same words together as the preview', () => {
  it('Clean line: the whole line, for the whole time', () => {
    const lines = texts(buildAss([cue], 'clean-line', canvas, fonts));
    expect(lines).toEqual([{ start: '0:00:10.00', end: '0:00:14.70', text: words.join(' ') }]);
  });

  it('Word by word: seven words at a time, the next group from its first word', () => {
    const lines = texts(buildAss([cue], 'word-by-word', canvas, fonts));
    const first = lines.filter(l => l.text === words.slice(0, 7).join(' ')), second = lines.filter(l => l.text === words.slice(7).join(' '));
    // One event for each spoken word, and nothing else.
    expect(first).toHaveLength(7);
    expect(second).toHaveLength(2);
    expect(lines).toHaveLength(9);
    expect(first[0]!.start).toBe('0:00:10.00');
    expect(first[6]!.end).toBe('0:00:13.50');
    expect(second[0]!.start).toBe('0:00:13.50');
    expect(second[1]!.end).toBe('0:00:14.70');
  });

  it('Bold pop: two or three big words at a time', () => {
    const lines = texts(buildAss([cue], 'bold-pop', canvas, fonts));
    expect([...new Set(lines.map(l => l.text))]).toEqual(['do this for', 'four weeks and', 'watch writing', 'back']);
    expect(lines[0]!.start).toBe('0:00:10.00');
    expect(lines[lines.length - 1]!.end).toBe('0:00:14.70');
  });
});
