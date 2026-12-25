import type { Look, SavedLook } from '@bmv/shared';

/** The five numbers a look comes down to, each -1..1 (fade 0..1). */
export interface LookValues { warmth: number; contrast: number; saturation: number; tint: number; fade: number }

/**
 * How far each number moves the picture. The preview in the browser draws the same look with CSS;
 * keep the two in step by changing them together.
 */
export const LOOK_SCALE = {
  /** Neutral light, in kelvin. */
  neutral: 6500,
  /** Kelvin moved at warmth 1. Warmer is a lower number. */
  kelvin: 2500,
  /** Contrast multiplier is 1 + contrast * this. */
  contrast: 0.5,
  /** Saturation multiplier is 1 + saturation * this. */
  saturation: 1,
  /** Green-magenta shift of the midtones at tint 1 (positive tint is magenta). */
  tint: 0.3,
  /** How far blacks lift, and whites drop, at fade 1 (share of full range). */
  fadeLift: 0.12,
  fadeDrop: 0.04,
  /** How strongly "correct" evens out exposure, 0..1. */
  correct: 0.35,
} as const;

const clamp = (n: number, lo = -1, hi = 1): number => Math.min(hi, Math.max(lo, n));
const n3 = (n: number): string => String(Math.round(n * 1000) / 1000);

/** The chosen look at its strength, plus the fine-tune sliders on top. */
export function lookValues(look: Look, looks: SavedLook[]): LookValues {
  const saved = looks.find(l => l.id === look.lookId);
  const s = saved ? clamp(look.strength, 0, 1) : 0;
  return {
    warmth: clamp((saved?.warmth ?? 0) * s + look.warmth),
    contrast: clamp((saved?.contrast ?? 0) * s + look.contrast),
    saturation: clamp((saved?.saturation ?? 0) * s + look.saturation),
    tint: clamp((saved?.tint ?? 0) * s),
    fade: clamp((saved?.fade ?? 0) * s, 0, 1),
  };
}

/**
 * The look as ffmpeg filters, in the order they are applied. Empty when the look changes nothing.
 * The colour filters work on red, green and blue, so they sit together between one change to RGB and one change back:
 * changing format is the slow part, and this way it happens once.
 */
export function lookToFfmpeg(look: Look, looks: SavedLook[]): string[] {
  const v = lookValues(look, looks);
  const rgb: string[] = [];
  if (look.correct) rgb.push(`normalize=smoothing=100:independence=0:strength=${LOOK_SCALE.correct}`);
  if (v.warmth) rgb.push(`colortemperature=temperature=${Math.round(LOOK_SCALE.neutral - v.warmth * LOOK_SCALE.kelvin)}:mix=1:pl=1`);
  if (v.tint) rgb.push(`colorbalance=gm=${n3(-v.tint * LOOK_SCALE.tint)}`);
  if (v.fade) rgb.push(`curves=master='0/${n3(v.fade * LOOK_SCALE.fadeLift)} 1/${n3(1 - v.fade * LOOK_SCALE.fadeDrop)}'`);
  const out = rgb.length ? ['format=rgb24', ...rgb, 'format=yuv420p'] : [];
  if (v.contrast || v.saturation) out.push(`eq=contrast=${n3(1 + v.contrast * LOOK_SCALE.contrast)}:saturation=${n3(1 + v.saturation * LOOK_SCALE.saturation)}`);
  return out;
}
