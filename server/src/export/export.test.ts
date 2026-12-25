import { describe, expect, it } from 'vitest';
import { BUILT_IN_LOOKS, gradePixel, resolveLook, type Look, type Media, type RGB } from '@bmv/shared';
import { matrixOf } from '../media/probe';
import { frameOf, frameRanges, rateOf } from './frame';
import { buildGraph, type GraphPlan } from './graph';
import { graphicFrames } from './graphics';
import { CUBE_SIZE, lookFilters, lookTable } from './look';

const look = (patch: Partial<Look>): Look => ({ correct: false, lookId: 'none', strength: 1, warmth: 0, contrast: 0, saturation: 0, ...patch });

describe('the look as a colour table', () => {
  const rows = (table: string) => table.trim().split('\n').filter(l => /^[\d.]+ [\d.]+ [\d.]+$/.test(l)).map(l => l.split(' ').map(Number) as RGB);
  it('is nothing at all for no look', () => {
    expect(lookTable(look({}), BUILT_IN_LOOKS)).toBeNull();
    expect(lookTable(look({ lookId: 'warm-studio', strength: 0 }), BUILT_IN_LOOKS)).toBeNull();
    // A correction that was asked for but never measured changes nothing either.
    expect(lookTable(look({ correct: true }), BUILT_IN_LOOKS)).toBeNull();
  });
  it('holds the shared formula at every point, with strength, fine-tune and correction in it', () => {
    const correction = { black: 0.03, white: 0.94, gamma: 1.1, rGain: 1.04, gGain: 1, bGain: 0.95 };
    const asked = look({ lookId: 'soft-film', strength: 0.6, warmth: 0.1, contrast: -0.05, saturation: 0.2, correct: true, correction });
    const table = rows(lookTable(asked, [])!);
    expect(table.length).toBe(CUBE_SIZE ** 3);
    const params = resolveLook(asked, []);
    const last = CUBE_SIZE - 1;
    for (const [r, g, b] of [[0, 0, 0], [last, last, last], [10, 40, 3], [64, 0, 31], [33, 33, 33]] as const) {
      const want = gradePixel([r / last, g / last, b / last], params);
      // Red changes fastest in a .cube file.
      table[r + g * CUBE_SIZE + b * CUBE_SIZE * CUBE_SIZE]!.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 5));
    }
  });
  it('is applied on red, green and blue in one go with the sizing, and comes back in the same colour matrix', () => {
    const l = lookFilters('look.cube', 'bt709');
    expect(l.scaleOptions).toContain('in_color_matrix=bt709');
    expect(l.filters).toEqual(['format=bgr0', 'lut3d=file=look.cube:interp=tetrahedral', 'scale=out_color_matrix=bt709:out_range=tv', 'format=yuv420p', 'setparams=range=tv:colorspace=bt709']);
    expect(lookFilters('look.cube', 'bt601').filters.at(-1)).toBe('setparams=range=tv:colorspace=smpte170m');
  });
  it('guesses the colour matrix as a browser does when the file does not say', () => {
    expect(matrixOf(undefined, 1080)).toBe('bt709');
    expect(matrixOf(undefined, 480)).toBe('bt601');
    expect(matrixOf('smpte170m', 1080)).toBe('bt601');
    expect(matrixOf('bt709', 360)).toBe('bt709');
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
  const plan: GraphPlan = { ranges: [{ from: 0, to: 30 }, { from: 60, to: 90 }], rate: { fps: 30, text: '30' }, hasAudio: true, frame: { crop: null, width: 1280, height: 720 }, look: null, matrix: 'bt709', captions: { file: 'captions.ass', fontsDir: '../../fonts' } };
  it('cuts picture and sound at the same instants and joins them', () => {
    const g = buildGraph(plan);
    expect(g.text).toContain('[vs1]trim=start_frame=60:end_frame=90,setpts=PTS-STARTPTS[v1]');
    expect(g.text).toContain('[as1]atrim=start=2.000000:end=3.000000,asetpts=PTS-STARTPTS');
    expect(g.text).toContain('[v0][a0][v1][a1]concat=n=2:v=1:a=1[vcut][acut]');
    expect(g.text).toContain('[vcut]scale=1280:720:flags=lanczos,subtitles=captions.ass:fontsdir=../../fonts,format=yuv420p[vout]');
    expect(g).toMatchObject({ video: '[vout]', audio: '[aout]' });
  });
  it('leaves sound out when the video has none', () => {
    const g = buildGraph({ ...plan, hasAudio: false, captions: null });
    expect(g.audio).toBeNull();
    expect(g.text).not.toContain('[0:a');
    expect(g.text).toContain('concat=n=2:v=1:a=0[vcut]');
  });
  it('puts the look after the sizing and before graphics, and captions on top of everything', () => {
    const logo = { kind: 'logo' as const, pattern: 'gfx-0-a%03d.png', count: 1, x: 1100, y: 28, from: 0, to: null, hold: true, files: [] };
    const title = { kind: 'title' as const, pattern: 'gfx-1-a%03d.png', count: 9, x: 60, y: 440, from: 121, to: 271, hold: true, files: [] };
    const going = { kind: 'title' as const, pattern: 'gfx-1-b%03d.png', count: 8, x: 60, y: 440, from: 271, to: 279, hold: false, files: [] };
    const g = buildGraph({ ...plan, look: 'look.cube', graphics: [logo, title, going] }).text;
    expect(g).toContain('[vcut]scale=1280:720:flags=lanczos:in_color_matrix=bt709,format=bgr0,lut3d=file=look.cube:interp=tetrahedral,');
    expect(g).toContain("[vpic][gfx0]overlay=x=1100:y=28:format=yuv420:eof_action=repeat:enable='gte(t,-0.016667)'[vg1]");
    expect(g).toContain('[2:v]setpts=PTS-STARTPTS+4.033333/TB,scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[gfx1]');
    expect(g).toContain("[vg1][gfx1]overlay=x=60:y=440:format=yuv420:eof_action=repeat:enable='gte(t,4.016667)*lt(t,9.016667)'[vg2]");
    expect(g).toContain("[vg2][gfx2]overlay=x=60:y=440:format=yuv420:eof_action=pass:enable='gte(t,9.016667)*lt(t,9.283333)'[vgfx]");
    expect(g).toContain('[vgfx]subtitles=captions.ass:fontsdir=../../fonts,format=yuv420p[vout]');
    expect(g.indexOf('lut3d')).toBeLessThan(g.indexOf('overlay'));
  });
  it('applies the look straight after the bright-range table, while the picture is still red, green and blue', () => {
    const sdr = { scale: ':in_color_matrix=bt2020', filters: ['format=gbrp10le', 'lut3d=file=../../luts/hlg.cube:interp=tetrahedral', 'scale=out_color_matrix=bt709:out_range=tv', 'format=yuv420p'] };
    const g = buildGraph({ ...plan, sdr, look: 'look.cube', captions: null }).text;
    expect(g).toContain('scale=1280:720:flags=lanczos:in_color_matrix=bt2020,format=gbrp10le,lut3d=file=../../luts/hlg.cube:interp=tetrahedral,lut3d=file=look.cube:interp=tetrahedral,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p');
  });
});

describe('when a graphic is seen', () => {
  it('counts whole frames, and stays to the last frame when its end reaches the end', () => {
    expect(graphicFrames({ startOut: 4, endOut: 9 }, 30, 20)).toEqual({ start: 120, end: 270, toEnd: false });
    expect(graphicFrames({ startOut: 0, endOut: 600 }, 30, 20)).toEqual({ start: 0, end: 600, toEnd: true });
    expect(graphicFrames({ startOut: 25, endOut: 30 }, 30, 20)).toBeNull();
  });
});
