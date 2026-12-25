import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { tidyWords } from './tidy';
import { openWav, readWav } from './wav';
import { firstHole, joinWindows, stuck, unheard, unstick, voicedFrames, voicedSeconds, windowsOf } from './windows';

const w = (text: string, start: number, end: number) => ({ text, start, end });

describe('windows of sound', () => {
  it('covers the whole length, each window sharing 5 seconds with the next', () => {
    expect(windowsOf(12)).toEqual([{ start: 0, end: 12 }]);
    expect(windowsOf(30)).toEqual([{ start: 0, end: 30 }]);
    expect(windowsOf(45)).toEqual([{ start: 0, end: 30 }, { start: 25, end: 45 }]);
    const hour = windowsOf(3600);
    expect(hour.length).toBe(144);
    expect(hour[hour.length - 1]!.end).toBe(3600);
    hour.forEach((win, i) => { if (i) expect(win.start).toBe(hour[i - 1]!.end - 5); });
  });

  it('joins two windows in a gap between words: nothing twice, nothing lost', () => {
    const before = [w('one', 24.0, 24.4), w('two', 25.2, 25.6), w('three', 25.7, 26.1), w('four', 27.6, 28.0), w('fi', 29.7, 30)];
    const after = [w('two', 25.25, 25.6), w('three', 25.72, 26.1), w('four', 27.62, 28.0), w('five', 29.7, 30.1), w('six', 30.3, 30.6)];
    expect(joinWindows(before, after, 25, 30).map(x => x.text)).toEqual(['one', 'two', 'three', 'four', 'five', 'six']);
    expect(joinWindows([], after, 25, 30)).toEqual(after);
    // Words spoken without a break still join once each.
    const run = (from: number) => Array.from({ length: 20 }, (_, i) => w(`w${i}`, 24 + i * 0.3, 24.28 + i * 0.3)).filter(x => x.start >= from);
    expect(joinWindows(run(0).filter(x => x.end <= 30), run(25), 25, 30).map(x => x.text)).toEqual(run(0).map(x => x.text));
  });

  it('knows sound from silence, and when the model gave up on a window', () => {
    const rate = 16000;
    const tone = Float32Array.from({ length: rate * 10 }, (_, i) => (i < rate * 6 ? 0.2 * Math.sin(i / 8) : 0.0004 * Math.sin(i / 3)));
    expect(voicedSeconds(tone, rate)).toBeCloseTo(6, 0);
    expect(voicedSeconds(new Float32Array(rate * 10), rate)).toBe(0);
    expect(voicedSeconds(Float32Array.from({ length: rate * 10 }, (_, i) => 0.0005 * Math.sin(i / 5)), rate)).toBe(0);
  });

  it('notices a stretch of voice that no word accounts for', () => {
    const rate = 16000;
    // Voice from 0 to 28 seconds; the model wrote words only up to second 9, as happened on a real address.
    const voiced = voicedFrames(Float32Array.from({ length: rate * 30 }, (_, i) => (i < rate * 28 ? 0.2 * Math.sin(i / 8) : 0)));
    const words = Array.from({ length: 30 }, (_, i) => w(`w${i}`, i * 0.3, i * 0.3 + 0.25));
    expect(unheard(words, voiced)).toBeCloseTo(28 - 9.45, 0);
    expect(unheard(words, voiced, words[29]!.end)).toBeCloseTo(28 - 9.45, 0);
    expect(unheard([], voiced)).toBeCloseTo(28, 0);
    // A pause for breath inside speech is not a miss.
    const all = Array.from({ length: 70 }, (_, i) => w(`w${i}`, i * 0.4, i * 0.4 + 0.25));
    expect(unheard(all, voiced)).toBe(0);
    expect(firstHole(all, voiced, 30)).toBeNull();
    // Words up to second 9, then one stray word at 27: the hole is between them, and that is what gets heard again.
    expect(firstHole([...words, w('And', 27, 27.3)], voiced, 30)).toMatchObject({ from: 8.95, to: 27, after: 30 });
    expect(firstHole(words, voiced, 30)).toMatchObject({ from: 8.95, to: 30, after: 30 });
  });

  it('reads a sound file a stretch at a time', async () => {
    const file = path.join(os.tmpdir(), `bmv-wav-${process.pid}.wav`);
    const data = Buffer.alloc(2000);
    for (let i = 0; i < 1000; i++) data.writeInt16LE(i * 30, i * 2);
    const head = Buffer.alloc(44 + 26);
    head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + 26 + data.length, 4); head.write('WAVEfmt ', 8, 'latin1'); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(16000, 24); head.writeUInt32LE(32000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
    // A note chunk before the sound, as ffmpeg writes one.
    head.write('LIST', 36, 'latin1'); head.writeUInt32LE(18, 40); head.write('data', 62, 'latin1'); head.writeUInt32LE(data.length, 66);
    fs.writeFileSync(file, Buffer.concat([head, data]));
    try {
      const wav = await openWav(file);
      expect(wav.samples).toBe(1000);
      const part = await wav.read(500, 510);
      expect(part.length).toBe(10);
      expect(part[0]).toBeCloseTo((500 * 30) / 32768, 5);
      expect((await wav.read(990, 2000)).length).toBe(10);
      await wav.close();
      expect((await readWav(file)).length).toBe(1000);
    } finally {
      fs.rmSync(file, { force: true });
    }
  });

  it('leaves out the model describing a sound', () => {
    expect(tidyWords([w('[Music]', 0, 2), w('So,', 3, 3.2), w('(applause)', 4, 5), w('thanks.', 6, 6.4), w('[BLANK_AUDIO]', 7, 8), w('♪', 9, 10)], 12).map(x => x.text)).toEqual(['So,', 'thanks.']);
  });

  it('joins a word the model split at a hyphen, a comma or a point', () => {
    expect(tidyWords([w('a', 0, 0.2), w('full', 0.3, 0.6), w('-time', 0.62, 0.9), w('job.', 1, 1.3)], 5).map(x => x.text)).toEqual(['a', 'full-time', 'job.']);
    expect(tidyWords([w('maybe', 0, 0.2), w('6', 0.3, 0.5), w(',000', 0.5, 0.9), w('or', 1, 1.1), w('0', 1.2, 1.3), w('.2', 1.3, 1.5), w('%', 1.5, 1.7), w('D', 2, 2.1), w('.C.', 2.1, 2.3)], 5).map(x => x.text))
      .toEqual(['maybe', '6,000', 'or', '0.2%', 'D.C.']);
  });

  it('sees the model going round in circles, and takes the rounds out', () => {
    const say = (text: string) => text.split(' ').map((t, i) => w(t, i * 0.3, i * 0.3 + 0.25));
    // Seen on a real talk: the filler line made the model write this for half a minute.
    const loop = say('of all of us. Um, so, uh, I think, uh, I think, uh, I think, uh, I think, uh, I think, uh, I think, and then');
    expect(stuck(loop)).toBe(true);
    expect(unstick(loop).map(x => x.text).join(' ')).toBe('of all of us. Um, so, uh, I think, and then');
    expect(stuck(say('It is very, very, very important that we, that we, that we try. I think so. I think not.'))).toBe(false);
    expect(stuck(say('no no no no no no'))).toBe(true);
    // Seen over the closing music of a real talk: nine words, four and a half times.
    expect(stuck(say("I'm sure the background code for the wrong project and ".repeat(4) + "I'm sure the"))).toBe(true);
    // A sentence said twice, or three times, is a retake, not the model stuck.
    expect(stuck(say('The reason is simple. You are writing for everyone. '.repeat(3)))).toBe(false);
    expect(stuck(say('thank you. thank you. thank you. thank you.'))).toBe(true);
  });
});
