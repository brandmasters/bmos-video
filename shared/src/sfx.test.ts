import { describe, expect, it } from 'vitest';
import { renderSfx, SFX, SFX_IDS, sfxRecipe, wavBytes } from './index';

describe('sound effect recipes', () => {
  it('render to the right length, audible, never clipped, ending in silence', () => {
    for (const id of SFX_IDS) {
      const samples = renderSfx(SFX[id], 48000);
      expect(samples.length).toBe(Math.round(SFX[id].duration * 48000));
      let peak = 0;
      for (const s of samples) { expect(Number.isFinite(s)).toBe(true); peak = Math.max(peak, Math.abs(s)); }
      expect(peak).toBeGreaterThan(0.1);
      expect(peak).toBeLessThanOrEqual(1);
      expect(Math.abs(samples[samples.length - 1]!)).toBeLessThan(0.01);
      expect(Math.abs(samples[0]!)).toBeLessThan(0.05);
    }
  });
  it('give the same samples every time', () => {
    expect(Array.from(renderSfx(SFX.whoosh, 8000))).toEqual(Array.from(renderSfx(SFX.whoosh, 8000)));
  });
  it('are found by id', () => {
    expect(sfxRecipe('tick')?.name).toBe('Tick');
    expect(sfxRecipe('nope')).toBeNull();
    expect(sfxRecipe(undefined)).toBeNull();
  });
  it('the whoosh builds, the pop is loudest at once', () => {
    const loudestAt = (id: (typeof SFX_IDS)[number]) => { const s = renderSfx(SFX[id], 16000); let at = 0; s.forEach((v, i) => { if (Math.abs(v) > Math.abs(s[at]!)) at = i; }); return at / s.length; };
    expect(loudestAt('whoosh')).toBeGreaterThan(0.35);
    expect(loudestAt('soft-pop')).toBeLessThan(0.2);
  });
});

describe('wav', () => {
  it('writes a 16-bit file with a correct header', () => {
    const bytes = wavBytes([new Float32Array([0, 1, -1, 0.5])], 8000);
    const view = new DataView(bytes.buffer);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF');
    expect(bytes.length).toBe(44 + 8);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint16(22, true)).toBe(1);
    expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true)]).toEqual([0, 32767, -32768]);
  });
});
