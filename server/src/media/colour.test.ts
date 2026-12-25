import { describe, expect, it } from 'vitest';
import { toSdr } from './colour';
import { workingRate } from './probe';

describe('bright-range (HDR) colour to ordinary colour', () => {
  it('keeps black black, grey grey, and paper white near white', () => {
    for (const kind of ['hlg', 'pq'] as const) {
      expect(toSdr(kind, 0, 0, 0)).toEqual([0, 0, 0]);
      const mid = toSdr(kind, 0.4, 0.4, 0.4);
      expect(Math.max(...mid) - Math.min(...mid)).toBeLessThan(0.01);
      const top = toSdr(kind, 1, 1, 1);
      top.forEach(v => expect(v).toBeGreaterThan(0.97));
    }
    // HLG says 75% is paper white; PQ says 58% (203 nits) is.
    expect(toSdr('hlg', 0.75, 0.75, 0.75)[1]).toBeGreaterThan(0.9);
    expect(toSdr('pq', 0.58, 0.58, 0.58)[1]).toBeGreaterThan(0.9);
    expect(toSdr('hlg', 0.5, 0.5, 0.5)[1]).toBeGreaterThan(0.45);
    expect(toSdr('hlg', 0.5, 0.5, 0.5)[1]).toBeLessThan(0.65);
  });
  it('never brightens as the file darkens, and keeps a colour its colour', () => {
    let last = -1;
    for (let v = 0; v <= 1.0001; v += 0.02) { const g = toSdr('hlg', v, v, v)[1]; expect(g).toBeGreaterThanOrEqual(last); last = g; }
    const [r, g, b] = toSdr('hlg', 0.55, 0.4, 0.4);
    expect(r).toBeGreaterThan(g + 0.1);
    expect(Math.abs(g - b)).toBeLessThan(0.05);
  });
});

describe('the frame rate to work at', () => {
  it('keeps a steady rate as it is', () => {
    expect(workingRate(25, 25)).toBe(25);
    expect(workingRate(29.97, 29.97)).toBe(29.97);
    expect(workingRate(0, 0)).toBe(30);
  });
  it('uses the rate an uneven file was aiming for', () => {
    expect(workingRate(20.43, 29.97)).toBe(29.97);
    expect(workingRate(27.31, 30)).toBe(30);
    expect(workingRate(58.2, 60)).toBe(60);
    // Some files only say "90000": then the nearest standard rate that loses no frames.
    expect(workingRate(27.31, 90000)).toBe(30);
    expect(workingRate(23.1, 1000)).toBe(24);
  });
});
