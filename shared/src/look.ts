/**
 * The look: ONE definition of the colour maths.
 *
 * The browser preview (a WebGL shader in web/src/look/renderer.ts), the look thumbnails and the
 * export must all give the same picture, so every one of them follows this file:
 *
 *   resolveLook(look, savedLooks)  ->  LookParams   what the project asks for, as plain numbers
 *   lookNumbers(params)            ->  LookNumbers  the constants of the formula (the shader's uniforms)
 *   gradePixel(rgb, params)        ->  rgb          the formula itself, on one pixel
 *   lookCube(params, size)         ->  string       the same formula as a .cube 3D table (ffmpeg `lut3d`)
 *
 * The formula works on the picture's own red, green and blue values, 0..1, exactly as they are
 * stored in the video (gamma-encoded Rec.709 / sRGB, full range). Nothing is made linear first.
 * For a pixel c = (r, g, b), with n = lookNumbers(params):
 *
 *   1. Correction (only when `look.correct` is true and numbers were measured):
 *        c = clamp01((c * n.gain - n.black) * n.range) ^ n.invGamma        per channel
 *   2. Warmth and tint, as one gain per channel:
 *        c = c * n.temp
 *   3. Contrast around mid grey:
 *        c = (c - 0.5) * n.contrast + 0.5
 *   4. Saturation around Rec.709 luma:
 *        y = 0.2126 r + 0.7152 g + 0.0722 b;   c = y + (c - y) * n.saturation
 *   5. Fade (blacks lifted, whites a little lower):
 *        c = n.lift + c * n.scale
 *   6. c = clamp01(c)
 *
 * Strength (`look.strength`, 0..1) scales the chosen look's own numbers before the fine-tune
 * sliders are added, so the sliders keep working at any strength. "Before" is the untouched pixel.
 */
import { BUILT_IN_LOOKS } from './defaults';
import type { Correction, Look, SavedLook } from './model';

export type RGB = [number, number, number];

/** How far each number moves the picture at 1. */
export const LOOK_MATHS = {
  /** Red gain up and blue gain down at warmth 1. */
  warmth: 0.3,
  /** Green follows warmth a little, so warm does not turn pink. */
  warmthGreen: 0.03,
  /** Green gain down at tint 1 (positive tint is magenta); red and blue go up by half of it. */
  tint: 0.12,
  /** Contrast multiplier is 1 + contrast * this. */
  contrast: 0.5,
  /** Saturation multiplier is 1 + saturation * this. */
  saturation: 1,
  /** How far blacks lift, and whites drop, at fade 1 (share of full range). */
  fadeLift: 0.12,
  fadeDrop: 0.04,
} as const;

/** Rec.709 luma weights. */
export const LUMA: RGB = [0.2126, 0.7152, 0.0722];

/** What a project's look comes down to. Each -1..1, fade 0..1. `correction` is null when there is none to apply. */
export interface LookParams {
  correction: Correction | null;
  warmth: number;
  tint: number;
  contrast: number;
  saturation: number;
  fade: number;
}

/** The constants of the formula. The shader takes exactly these as uniforms. */
export interface LookNumbers {
  /** 1 when step 1 runs, else 0. */
  correct: 0 | 1;
  gain: RGB;
  black: number;
  /** 1 / (white - black) */
  range: number;
  /** 1 / gamma */
  invGamma: number;
  temp: RGB;
  contrast: number;
  saturation: number;
  lift: number;
  scale: number;
}

export const NO_CORRECTION: Correction = { black: 0, white: 1, gamma: 1, rGain: 1, gGain: 1, bGain: 1 };

/** Safe ranges for a correction. Inside them skin stays skin. */
export const CORRECTION_LIMITS = {
  black: [0, 0.08], white: [0.85, 1], gamma: [0.9, 1.2], gain: [0.92, 1.08],
} as const;

const clamp = (n: number, lo = -1, hi = 1): number => Math.min(hi, Math.max(lo, n));
const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The saved or built-in look a project points at, or null for "none" and for a look that was removed. */
export function findLook(lookId: string, savedLooks: SavedLook[]): SavedLook | null {
  return savedLooks.find(l => l.id === lookId) ?? BUILT_IN_LOOKS.find(l => l.id === lookId) ?? null;
}

/** The chosen look at its strength, the fine-tune sliders on top, and the correction if it is switched on. */
export function resolveLook(look: Look, savedLooks: SavedLook[]): LookParams {
  const saved = findLook(look.lookId, savedLooks);
  const s = saved ? clamp(look.strength, 0, 1) : 0;
  return {
    correction: look.correct && look.correction ? look.correction : null,
    warmth: clamp((saved?.warmth ?? 0) * s + look.warmth),
    tint: clamp((saved?.tint ?? 0) * s),
    contrast: clamp((saved?.contrast ?? 0) * s + look.contrast),
    saturation: clamp((saved?.saturation ?? 0) * s + look.saturation),
    fade: clamp((saved?.fade ?? 0) * s, 0, 1),
  };
}

/** True when the look leaves every pixel as it is, so nothing needs drawing. */
export function isPlainLook(p: LookParams): boolean {
  return !p.correction && !p.warmth && !p.tint && !p.contrast && !p.saturation && !p.fade;
}

export function lookNumbers(p: LookParams): LookNumbers {
  const c = p.correction;
  const M = LOOK_MATHS;
  return {
    correct: c ? 1 : 0,
    gain: c ? [c.rGain, c.gGain, c.bGain] : [1, 1, 1],
    black: c ? c.black : 0,
    range: c ? 1 / Math.max(0.05, c.white - c.black) : 1,
    invGamma: c ? 1 / Math.max(0.05, c.gamma) : 1,
    temp: [
      1 + M.warmth * p.warmth + (M.tint / 2) * p.tint,
      1 + M.warmthGreen * p.warmth - M.tint * p.tint,
      1 - M.warmth * p.warmth + (M.tint / 2) * p.tint,
    ],
    contrast: 1 + M.contrast * p.contrast,
    saturation: 1 + M.saturation * p.saturation,
    lift: M.fadeLift * p.fade,
    scale: 1 - (M.fadeLift + M.fadeDrop) * p.fade,
  };
}

/** The formula on one pixel, writing into `out`. Channels are 0..1. */
export function gradeWith(n: LookNumbers, r: number, g: number, b: number, out: RGB): RGB {
  if (n.correct) {
    r = Math.pow(clamp01((r * n.gain[0] - n.black) * n.range), n.invGamma);
    g = Math.pow(clamp01((g * n.gain[1] - n.black) * n.range), n.invGamma);
    b = Math.pow(clamp01((b * n.gain[2] - n.black) * n.range), n.invGamma);
  }
  r *= n.temp[0]; g *= n.temp[1]; b *= n.temp[2];
  r = (r - 0.5) * n.contrast + 0.5;
  g = (g - 0.5) * n.contrast + 0.5;
  b = (b - 0.5) * n.contrast + 0.5;
  const y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
  r = y + (r - y) * n.saturation;
  g = y + (g - y) * n.saturation;
  b = y + (b - y) * n.saturation;
  out[0] = clamp01(n.lift + r * n.scale);
  out[1] = clamp01(n.lift + g * n.scale);
  out[2] = clamp01(n.lift + b * n.scale);
  return out;
}

/** One pixel through the look. `rgb` and the result are 0..1. */
export function gradePixel(rgb: RGB, p: LookParams): RGB {
  return gradeWith(lookNumbers(p), rgb[0], rgb[1], rgb[2], [0, 0, 0]);
}

/** A whole picture through the look, in place. `data` is RGBA bytes (canvas ImageData); alpha is left alone. */
export function gradeRGBA(data: Uint8ClampedArray | Uint8Array, p: LookParams): void {
  const n = lookNumbers(p);
  const px: RGB = [0, 0, 0];
  for (let i = 0; i + 3 < data.length; i += 4) {
    gradeWith(n, data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255, px);
    data[i] = Math.round(px[0] * 255); data[i + 1] = Math.round(px[1] * 255); data[i + 2] = Math.round(px[2] * 255);
  }
}

/**
 * The look as a .cube 3D table, red changing fastest: the file ffmpeg's `lut3d` reads.
 * Rendering through it gives the export the same numbers as the preview.
 */
export function lookCube(p: LookParams, size = 33): string {
  const n = lookNumbers(p);
  const px: RGB = [0, 0, 0];
  const lines = ['TITLE "Brandmasters look"', `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0'];
  const last = size - 1;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    gradeWith(n, r / last, g / last, b / last, px);
    lines.push(`${px[0].toFixed(6)} ${px[1].toFixed(6)} ${px[2].toFixed(6)}`);
  }
  return lines.join('\n') + '\n';
}

/**
 * "Correct the footage": measures a mild correction from a few small frames of the video.
 * `frames` are RGBA bytes (any size; about 64 px wide is plenty), taken across the kept video.
 *
 *  - black and white points: the 1st and 99th percentile of luma, never pulled in further than CORRECTION_LIMITS;
 *  - white balance: grey world over the midtones (luma 0.15..0.85), half applied, scaled so brightness does not
 *    change, then each gain kept within 8 percent;
 *  - gamma: a median luma between 0.4 and 0.55 is left alone; outside, it is moved 60 percent of the way
 *    to the nearer edge of that band, kept within 0.9..1.2.
 */
export function measureCorrection(frames: ArrayLike<number>[]): Correction {
  const hist = new Array<number>(256).fill(0);
  let total = 0, mids = 0, mr = 0, mg = 0, mb = 0;
  for (const f of frames) {
    for (let i = 0; i + 3 < f.length; i += 4) {
      const r = f[i]! / 255, g = f[i + 1]! / 255, b = f[i + 2]! / 255;
      const y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
      hist[Math.min(255, Math.round(y * 255))]! += 1;
      total += 1;
      if (y > 0.15 && y < 0.85) { mids += 1; mr += r; mg += g; mb += b; }
    }
  }
  if (!total) return { ...NO_CORRECTION };
  const at = (share: number): number => {
    let seen = 0;
    for (let i = 0; i < 256; i++) { seen += hist[i]!; if (seen >= total * share) return i / 255; }
    return 1;
  };
  const L = CORRECTION_LIMITS;
  const black = clamp(at(0.01), L.black[0], L.black[1]);
  const white = clamp(at(0.99), L.white[0], L.white[1]);

  let gains: RGB = [1, 1, 1];
  if (mids > total * 0.05 && mr > 0 && mg > 0 && mb > 0) {
    const grey = (mr + mg + mb) / 3;
    const half = (mean: number) => 1 + 0.5 * (grey / mean - 1);
    const raw: RGB = [half(mr), half(mg), half(mb)];
    const keep = 1 / (LUMA[0] * raw[0] + LUMA[1] * raw[1] + LUMA[2] * raw[2]);
    const safe = (gain: number) => clamp(gain * keep, L.gain[0], L.gain[1]);
    gains = [safe(raw[0]), safe(raw[1]), safe(raw[2])];
  }

  const mid = clamp01((at(0.5) - black) / (white - black));
  let gamma = 1;
  const aim = mid < 0.4 ? 0.4 : mid > 0.55 ? 0.55 : mid;
  if (aim !== mid && mid > 0.02 && mid < 0.98) gamma = clamp(1 + 0.6 * (Math.log(mid) / Math.log(aim) - 1), L.gamma[0], L.gamma[1]);

  return { black: r3(black), white: r3(white), gamma: r3(gamma), rGain: r3(gains[0]), gGain: r3(gains[1]), bGain: r3(gains[2]) };
}

/** A look made from what is on screen now: the chosen look at its strength with the fine-tune folded in. */
export function lookFromParams(id: string, name: string, by: string, p: LookParams): SavedLook {
  return { id, name, by, warmth: r3(p.warmth), contrast: r3(p.contrast), saturation: r3(p.saturation), tint: r3(p.tint), fade: r3(p.fade) };
}
