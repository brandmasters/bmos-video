import { LOOK_MATHS, type LookParams } from '@bmv/shared';

const n3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The look as CSS filters, for a browser without WebGL. Close, not exact:
 * CSS has no per-channel gain, so warmth is a little sepia and coolness a small turn of hue.
 */
export function cssLook(p: LookParams): string {
  const out: string[] = [];
  const c = p.correction;
  if (c) {
    const range = 1 / Math.max(0.05, c.white - c.black);
    out.push(`brightness(${n3(1 + (c.gamma - 1) * 0.8 - c.black)})`, `contrast(${n3(range)})`);
  }
  if (p.warmth > 0) out.push(`sepia(${n3(p.warmth * 0.6)})`);
  if (p.warmth < 0) out.push(`hue-rotate(${n3(p.warmth * -18)}deg)`);
  if (p.contrast || p.fade) out.push(`contrast(${n3((1 + LOOK_MATHS.contrast * p.contrast) * (1 - (LOOK_MATHS.fadeLift + LOOK_MATHS.fadeDrop) * p.fade))})`);
  if (p.fade) out.push(`brightness(${n3(1 + LOOK_MATHS.fadeLift * p.fade * 0.5)})`);
  if (p.saturation) out.push(`saturate(${n3(1 + LOOK_MATHS.saturation * p.saturation)})`);
  return out.join(' ') || 'none';
}
