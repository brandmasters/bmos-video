import { describe, expect, it } from 'vitest';
import { BUILT_IN_LOOKS, findLook, gradePixel, gradeRGBA, isPlainLook, lookCube, lookFromParams, lookNumbers, measureCorrection, resolveLook, CORRECTION_LIMITS } from './index';
import type { Look, LookParams, RGB, SavedLook } from './index';

const look = (patch: Partial<Look> = {}): Look => ({ correct: false, lookId: 'none', strength: 1, warmth: 0, contrast: 0, saturation: 0, ...patch });
const plain: LookParams = { correction: null, warmth: 0, tint: 0, contrast: 0, saturation: 0, fade: 0 };
const near = (a: RGB, b: RGB, digits = 6) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));
const frame = (fill: (i: number) => [number, number, number], pixels = 400): number[] => {
  const out: number[] = [];
  for (let i = 0; i < pixels; i++) out.push(...fill(i), 255);
  return out;
};

describe('resolveLook', () => {
  it('is plain for no look', () => {
    expect(resolveLook(look(), [])).toEqual(plain);
    expect(isPlainLook(resolveLook(look(), []))).toBe(true);
  });
  it('finds built-in looks without being given them', () => {
    expect(resolveLook(look({ lookId: 'warm-studio' }), [])).toMatchObject({ warmth: 0.25, contrast: 0.1, saturation: 0.1, tint: 0.03, fade: 0 });
  });
  it('scales the look by its strength and adds the fine-tune on top', () => {
    const p = resolveLook(look({ lookId: 'soft-film', strength: 0.5, warmth: 0.2, contrast: -0.1 }), BUILT_IN_LOOKS);
    expect(p.warmth).toBeCloseTo(0.25);
    expect(p.contrast).toBeCloseTo(-0.15);
    expect(p.saturation).toBeCloseTo(-0.1);
    expect(p.fade).toBeCloseTo(0.125);
  });
  it('prefers a saved look, and treats a removed look as none', () => {
    const mine: SavedLook = { id: 'look_1', name: 'Mine', by: 'you', warmth: 0.4, contrast: 0, saturation: 0, tint: 0, fade: 0 };
    expect(resolveLook(look({ lookId: 'look_1' }), [mine]).warmth).toBe(0.4);
    expect(findLook('look_gone', [mine])).toBeNull();
    expect(isPlainLook(resolveLook(look({ lookId: 'look_gone' }), [mine]))).toBe(true);
  });
  it('uses the correction only while it is switched on', () => {
    const correction = { black: 0.04, white: 0.95, gamma: 1.1, rGain: 1.02, gGain: 1, bGain: 0.97 };
    expect(resolveLook(look({ correct: true, correction }), []).correction).toEqual(correction);
    expect(resolveLook(look({ correct: false, correction }), []).correction).toBeNull();
    expect(resolveLook(look({ correct: true }), []).correction).toBeNull();
  });
  it('keeps every number in range', () => {
    const p = resolveLook(look({ lookId: 'warm-studio', warmth: 1, contrast: -1, saturation: 1 }), []);
    expect([p.warmth, p.contrast, p.saturation]).toEqual([1, -0.9, 1]);
  });
});

describe('gradePixel', () => {
  it('leaves a pixel alone for a plain look', () => {
    near(gradePixel([0.2, 0.5, 0.8], plain), [0.2, 0.5, 0.8]);
  });
  it('warmer means more red and less blue; cooler the other way', () => {
    const [r, g, b] = gradePixel([0.5, 0.5, 0.5], { ...plain, warmth: 0.5 });
    expect(r).toBeCloseTo(0.575); expect(g).toBeCloseTo(0.5075); expect(b).toBeCloseTo(0.425);
    const cool = gradePixel([0.5, 0.5, 0.5], { ...plain, warmth: -0.5 });
    expect(cool[2]).toBeGreaterThan(cool[0]);
  });
  it('positive tint is magenta', () => {
    const [r, g, b] = gradePixel([0.5, 0.5, 0.5], { ...plain, tint: 1 });
    expect(g).toBeCloseTo(0.44); expect(r).toBeCloseTo(0.53); expect(b).toBeCloseTo(0.53);
  });
  it('contrast pivots on mid grey', () => {
    near(gradePixel([0.5, 0.5, 0.5], { ...plain, contrast: 1 }), [0.5, 0.5, 0.5]);
    near(gradePixel([0.7, 0.7, 0.7], { ...plain, contrast: 1 }), [0.8, 0.8, 0.8]);
    near(gradePixel([0.3, 0.3, 0.3], { ...plain, contrast: -1 }), [0.4, 0.4, 0.4]);
  });
  it('saturation keeps luma and reaches grey at -1', () => {
    const y = 0.2126 * 0.8 + 0.7152 * 0.4 + 0.0722 * 0.2;
    near(gradePixel([0.8, 0.4, 0.2], { ...plain, saturation: -1 }), [y, y, y]);
    const [r, , b] = gradePixel([0.8, 0.4, 0.2], { ...plain, saturation: 0.5 });
    expect(r).toBeGreaterThan(0.8); expect(b).toBeLessThan(0.2);
  });
  it('fade lifts black and lowers white', () => {
    near(gradePixel([0, 0, 0], { ...plain, fade: 1 }), [0.12, 0.12, 0.12]);
    near(gradePixel([1, 1, 1], { ...plain, fade: 1 }), [0.96, 0.96, 0.96]);
  });
  it('correction sets the levels, the gamma and the white balance', () => {
    const correction = { black: 0.1, white: 0.9, gamma: 1, rGain: 1, gGain: 1, bGain: 1 };
    near(gradePixel([0.1, 0.5, 0.9], { ...plain, correction }), [0, 0.5, 1]);
    const lifted = gradePixel([0.25, 0.25, 0.25], { ...plain, correction: { black: 0, white: 1, gamma: 2, rGain: 1, gGain: 1, bGain: 1 } });
    near(lifted, [0.5, 0.5, 0.5]);
    const balanced = gradePixel([0.5, 0.5, 0.5], { ...plain, correction: { black: 0, white: 1, gamma: 1, rGain: 1.05, gGain: 1, bGain: 0.95 } });
    near(balanced, [0.525, 0.5, 0.475]);
  });
  it('never leaves 0..1', () => {
    for (const c of gradePixel([1, 0, 1], { ...plain, warmth: 1, contrast: 1, saturation: 1 })) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThanOrEqual(1); }
  });
  it('gradeRGBA matches gradePixel and leaves alpha alone', () => {
    const p = resolveLook(look({ lookId: 'soft-film' }), []);
    const data = new Uint8ClampedArray([200, 120, 40, 77]);
    gradeRGBA(data, p);
    const one = gradePixel([200 / 255, 120 / 255, 40 / 255], p).map(v => Math.round(v * 255));
    expect([...data]).toEqual([...one, 77]);
  });
  it('the shader numbers are the formula’s numbers', () => {
    const n = lookNumbers({ ...plain, warmth: 1, tint: 1, contrast: 1, saturation: 1, fade: 1, correction: { black: 0.05, white: 0.95, gamma: 1.25, rGain: 1.1, gGain: 1, bGain: 0.9 } });
    expect(n.correct).toBe(1);
    near(n.gain, [1.1, 1, 0.9]);
    near(n.temp, [1.36, 0.91, 0.76]);
    expect(n.range).toBeCloseTo(1 / 0.9); expect(n.invGamma).toBeCloseTo(0.8);
    expect([n.contrast, n.saturation]).toEqual([1.5, 2]);
    expect(n.lift).toBeCloseTo(0.12); expect(n.scale).toBeCloseTo(0.84);
  });
});

describe('lookCube', () => {
  it('writes a .cube table with red changing fastest', () => {
    const p = resolveLook(look({ lookId: 'warm-studio' }), []);
    const lines = lookCube(p, 5).trim().split('\n');
    expect(lines[1]).toBe('LUT_3D_SIZE 5');
    const rows = lines.slice(4);
    expect(rows).toHaveLength(125);
    const row = (r: number, g: number, b: number) => rows[r + g * 5 + b * 25]!.split(' ').map(Number) as RGB;
    near(row(4, 0, 0), gradePixel([1, 0, 0], p), 5);
    near(row(1, 2, 3), gradePixel([0.25, 0.5, 0.75], p), 5);
  });
  it('is the identity for a plain look', () => {
    const rows = lookCube(plain, 2).trim().split('\n').slice(4);
    expect(rows[1]).toBe('1.000000 0.000000 0.000000');
    expect(rows[7]).toBe('1.000000 1.000000 1.000000');
  });
});

describe('measureCorrection', () => {
  it('changes nothing it should not on a balanced, full-range picture', () => {
    const c = measureCorrection([frame(i => { const v = Math.round((i / 399) * 255); return [v, v, v]; })]);
    expect(c.black).toBeLessThanOrEqual(0.012); expect(c.white).toBeGreaterThanOrEqual(0.988);
    expect([c.rGain, c.gGain, c.bGain]).toEqual([1, 1, 1]);
    expect(c.gamma).toBe(1);
  });
  it('opens up a flat, dark picture, within the safe limits', () => {
    const c = measureCorrection([frame(i => { const v = 40 + Math.round((i / 399) * 110); return [v, v, v]; })]);
    expect(c.black).toBe(CORRECTION_LIMITS.black[1]);
    expect(c.white).toBe(CORRECTION_LIMITS.white[0]);
    expect(c.gamma).toBeGreaterThan(1);
    const out = gradePixel([95 / 255, 95 / 255, 95 / 255], { correction: c, warmth: 0, tint: 0, contrast: 0, saturation: 0, fade: 0 });
    expect(out[0]).toBeGreaterThan(95 / 255);
  });
  it('takes half of a colour cast out, never more than 8 percent, and keeps brightness', () => {
    const c = measureCorrection([frame(() => [150, 128, 100])]);
    expect(c.rGain).toBeLessThan(1); expect(c.bGain).toBeGreaterThan(1);
    for (const g of [c.rGain, c.gGain, c.bGain]) { expect(g).toBeGreaterThanOrEqual(0.92); expect(g).toBeLessThanOrEqual(1.08); }
    expect(0.2126 * c.rGain + 0.7152 * c.gGain + 0.0722 * c.bGain).toBeCloseTo(1, 1);
  });
  it('gives no correction for no frames', () => {
    expect(measureCorrection([])).toEqual({ black: 0, white: 1, gamma: 1, rGain: 1, gGain: 1, bGain: 1 });
  });
});

describe('lookFromParams', () => {
  it('saves what is on screen, without the correction', () => {
    const p = resolveLook(look({ lookId: 'warm-studio', strength: 1, warmth: 0.1, correct: true, correction: { black: 0, white: 1, gamma: 1.1, rGain: 1, gGain: 1, bGain: 1 } }), []);
    expect(lookFromParams('look_9', 'Evening', 'you', p)).toEqual({ id: 'look_9', name: 'Evening', by: 'you', warmth: 0.35, contrast: 0.1, saturation: 0.1, tint: 0.03, fade: 0 });
  });
});
