import { describe, expect, it } from 'vitest';
import { BUILT_IN_LOOKS, type Look, type Media } from '@bmv/shared';
import { frameOf, frameRanges, rateOf } from './frame';
import { buildGraph } from './graph';
import { lookToFfmpeg, lookValues } from './look';

const look = (patch: Partial<Look>): Look => ({ correct: false, lookId: 'none', strength: 1, warmth: 0, contrast: 0, saturation: 0, ...patch });

describe('lookToFfmpeg', () => {
  it('adds nothing for no look', () => {
    expect(lookToFfmpeg(look({}), BUILT_IN_LOOKS)).toEqual([]);
  });
  it('turns a built-in look into filters, warmer meaning fewer kelvin', () => {
    expect(lookToFfmpeg(look({ lookId: 'warm-studio' }), BUILT_IN_LOOKS)).toEqual([
      'format=rgb24', 'colortemperature=temperature=5875:mix=1:pl=1', 'colorbalance=gm=-0.009', 'format=yuv420p', 'eq=contrast=1.05:saturation=1.1',
    ]);
  });
  it('scales the look by its strength and adds the fine-tune on top', () => {
    expect(lookValues(look({ lookId: 'warm-studio', strength: 0.5, warmth: 0.1 }), BUILT_IN_LOOKS).warmth).toBeCloseTo(0.225);
    expect(lookToFfmpeg(look({ lookId: 'soft-film' }), BUILT_IN_LOOKS)).toContain("curves=master='0/0.03 1/0.99'");
  });
});

describe('frames', () => {
  const media = { width: 1920, height: 1080 } as Media;
  it('keeps the source shape and never scales up', () => {
    expect(frameOf(media, { aspect: 'source', height: 1080 })).toEqual({ crop: null, width: 1920, height: 1080 });
    expect(frameOf(media, { aspect: 'source', height: 2160 })).toEqual({ crop: null, width: 1920, height: 1080 });
    expect(frameOf(media, { aspect: '16:9', height: 720 })).toEqual({ crop: null, width: 1280, height: 720 });
  });
  it('crops the middle for a tall or square video', () => {
    expect(frameOf(media, { aspect: '9:16', height: 1080 })).toEqual({ crop: { width: 608, height: 1080 }, width: 608, height: 1080 });
    expect(frameOf(media, { aspect: '1:1', height: 720 })).toEqual({ crop: { width: 1080, height: 1080 }, width: 720, height: 720 });
  });
  it('snaps standard frame rates', () => {
    expect(rateOf(29.97).text).toBe('30000/1001');
    expect(rateOf(30).text).toBe('30');
  });
  it('moves kept stretches onto whole frames without losing length', () => {
    const kept = Array.from({ length: 200 }, (_, i) => ({ start: i * 1.01 + 0.013, end: i * 1.01 + 0.701 }));
    const ranges = frameRanges(kept, 30);
    const frames = ranges.reduce((n, r) => n + r.to - r.from, 0);
    expect(Math.abs(frames / 30 - 200 * 0.688)).toBeLessThan(1 / 30);
    ranges.forEach((r, i) => { if (i) expect(r.from).toBeGreaterThanOrEqual(ranges[i - 1]!.to); });
  });
});

describe('buildGraph', () => {
  const plan = { ranges: [{ from: 0, to: 30 }, { from: 60, to: 90 }], rate: { fps: 30, text: '30' }, hasAudio: true, frame: { crop: null, width: 1280, height: 720 }, look: ['eq=contrast=1.1'], captions: { file: 'captions.ass', fontsDir: '../../fonts' } };
  it('cuts picture and sound at the same instants and joins them', () => {
    const g = buildGraph(plan);
    expect(g.text).toContain('[vs1]trim=start_frame=60:end_frame=90,setpts=PTS-STARTPTS[v1]');
    expect(g.text).toContain('[as1]atrim=start=2.000000:end=3.000000,asetpts=PTS-STARTPTS');
    expect(g.text).toContain('[v0][a0][v1][a1]concat=n=2:v=1:a=1[vcut][acut]');
    expect(g.text).toContain('[vcut]scale=1280:720:flags=lanczos,eq=contrast=1.1,subtitles=captions.ass:fontsdir=../../fonts,format=yuv420p[vout]');
    expect(g).toMatchObject({ video: '[vout]', audio: '[aout]' });
  });
  it('leaves sound out when the video has none', () => {
    const g = buildGraph({ ...plan, hasAudio: false, captions: null });
    expect(g.audio).toBeNull();
    expect(g.text).not.toContain('[0:a');
    expect(g.text).toContain('concat=n=2:v=1:a=0[vcut]');
  });
});
