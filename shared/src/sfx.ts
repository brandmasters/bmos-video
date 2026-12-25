/**
 * The built-in sound effects, described as data and rendered by one pure function.
 * The browser plays the samples `renderSfx` returns; the export writes the very same samples
 * (`wavBytes`) and mixes them in, so a sound effect is identical in the preview and in the finished file.
 */

export type SfxId = 'soft-pop' | 'whoosh' | 'tick' | 'rise';

export interface SfxFilter {
  type: 'lowpass' | 'highpass' | 'bandpass';
  /** Hz at the layer's start; glides to `freqEnd` (exponentially) when given. */
  freq: number;
  freqEnd?: number;
  q: number;
}

/** One voice of a sound effect: an oscillator or noise, an optional filter, and a loudness envelope. */
export interface SfxLayer {
  source: 'sine' | 'triangle' | 'noise';
  /** Oscillators only: Hz at the layer's start; glides to `freqEnd` (exponentially) when given. */
  freq?: number;
  freqEnd?: number;
  filter?: SfxFilter;
  /** Seconds from the effect's start, and how long the layer sounds. */
  start: number;
  length: number;
  /** Envelope: a straight rise from 0 to `peak` over `attack` seconds, then peak × (1 − x)^curve, x running 0..1 over the rest. */
  attack: number;
  curve: number;
  peak: number;
}

export interface SfxRecipe {
  id: SfxId;
  name: string;
  /** Seconds. */
  duration: number;
  layers: SfxLayer[];
}

export const SFX: Record<SfxId, SfxRecipe> = {
  'soft-pop': {
    id: 'soft-pop', name: 'Soft pop', duration: 0.2,
    layers: [
      { source: 'sine', freq: 440, freqEnd: 150, start: 0, length: 0.2, attack: 0.004, curve: 3, peak: 0.8 },
      { source: 'noise', filter: { type: 'lowpass', freq: 2400, q: 0.7 }, start: 0, length: 0.025, attack: 0.001, curve: 2, peak: 0.12 },
    ],
  },
  whoosh: {
    id: 'whoosh', name: 'Whoosh', duration: 0.7,
    layers: [
      { source: 'noise', filter: { type: 'bandpass', freq: 380, freqEnd: 3400, q: 1.1 }, start: 0, length: 0.7, attack: 0.42, curve: 2, peak: 0.9 },
    ],
  },
  tick: {
    id: 'tick', name: 'Tick', duration: 0.07,
    layers: [
      { source: 'triangle', freq: 2100, start: 0, length: 0.07, attack: 0.001, curve: 4, peak: 0.5 },
      { source: 'noise', filter: { type: 'highpass', freq: 4200, q: 0.7 }, start: 0, length: 0.016, attack: 0.0005, curve: 2, peak: 0.18 },
    ],
  },
  rise: {
    id: 'rise', name: 'Rise', duration: 1.2,
    layers: [
      { source: 'sine', freq: 220, freqEnd: 880, start: 0, length: 1.2, attack: 1.02, curve: 2, peak: 0.42 },
      { source: 'noise', filter: { type: 'bandpass', freq: 700, freqEnd: 5200, q: 0.8 }, start: 0, length: 1.2, attack: 1.06, curve: 2, peak: 0.5 },
    ],
  },
};

export const SFX_IDS = Object.keys(SFX) as SfxId[];

export function sfxRecipe(id: string | undefined): SfxRecipe | null {
  return id && id in SFX ? SFX[id as SfxId] : null;
}

/** Repeatable noise: a 32-bit linear congruential generator. `state` is any whole number; returns the next state. */
export function nextNoise(state: number): number {
  return (Math.imul(state, 1664525) + 1013904223) >>> 0;
}

const glide = (from: number, to: number | undefined, x: number): number => (to === undefined || to === from ? from : from * Math.pow(to / from, x));

/** How often (in samples) a gliding filter's numbers are worked out again. */
const FILTER_EVERY = 16;

/** The effect as mono samples, -1..1. Pure maths, so the same recipe gives the same samples anywhere. */
export function renderSfx(recipe: SfxRecipe, sampleRate: number): Float32Array {
  const total = Math.max(1, Math.round(recipe.duration * sampleRate));
  const out = new Float32Array(total);
  recipe.layers.forEach((layer, layerIndex) => {
    const first = Math.round(layer.start * sampleRate);
    const count = Math.min(total - first, Math.round(layer.length * sampleRate));
    if (count <= 0) return;
    const attack = Math.max(1, Math.round(layer.attack * sampleRate));
    let phase = 0;
    let noise = 1000003 * (layerIndex + 1);
    // Filter state (direct form 1) and its numbers.
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    let b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
    for (let i = 0; i < count; i++) {
      const x = count > 1 ? i / (count - 1) : 0;
      let s: number;
      if (layer.source === 'noise') {
        noise = nextNoise(noise);
        s = noise / 2147483648 - 1;
      } else {
        phase += glide(layer.freq ?? 440, layer.freqEnd, x) / sampleRate;
        const turn = phase - Math.floor(phase);
        s = layer.source === 'sine' ? Math.sin(2 * Math.PI * turn) : 1 - 4 * Math.abs(turn - 0.5);
      }
      const f = layer.filter;
      if (f) {
        if (i % FILTER_EVERY === 0) {
          const w = (2 * Math.PI * Math.min(glide(f.freq, f.freqEnd, x), sampleRate * 0.45)) / sampleRate;
          const cos = Math.cos(w), alpha = Math.sin(w) / (2 * f.q);
          const a0 = 1 + alpha;
          if (f.type === 'lowpass') { b0 = (1 - cos) / 2 / a0; b1 = (1 - cos) / a0; b2 = b0; }
          else if (f.type === 'highpass') { b0 = (1 + cos) / 2 / a0; b1 = -(1 + cos) / a0; b2 = b0; }
          else { b0 = alpha / a0; b1 = 0; b2 = -alpha / a0; }
          a1 = (-2 * cos) / a0; a2 = (1 - alpha) / a0;
        }
        const y = b0 * s + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = s; y2 = y1; y1 = y;
        s = y;
      }
      const gain = i < attack ? (i / attack) * layer.peak : layer.peak * Math.pow(1 - (i - attack) / Math.max(1, count - attack), layer.curve);
      out[first + i] = out[first + i]! + s * gain;
    }
  });
  for (let i = 0; i < total; i++) out[i] = Math.max(-1, Math.min(1, out[i]!));
  return out;
}

/** A 16-bit PCM WAV file from samples (-1..1), one array per channel. */
export function wavBytes(channels: Float32Array[], sampleRate: number): Uint8Array {
  const frames = channels[0]?.length ?? 0;
  const n = channels.length || 1;
  const bytes = new Uint8Array(44 + frames * n * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + frames * n * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, n, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * n * 2, true); view.setUint16(32, n * 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, frames * n * 2, true);
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < n; c++) {
      const s = Math.max(-1, Math.min(1, channels[c]?.[i] ?? 0));
      view.setInt16(at, Math.round(s < 0 ? s * 32768 : s * 32767), true);
      at += 2;
    }
  }
  return bytes;
}
