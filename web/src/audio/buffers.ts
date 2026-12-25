import { create } from 'zustand';
import { renderSfx, SFX, wavBytes, type SfxId } from '@bmv/shared';
import { api } from '../api';
import { audioStore, waveformOf } from './audioStore';

/** Decoded audio is kept at one rate; the playing context resamples if its own differs. */
export const RATE = 48000;
/** Peaks kept per second of a track, for drawing it. */
export const PEAKS_PER_SECOND = 50;

export interface TrackInfo { state: 'loading' | 'ready' | 'missing'; duration: number; peaks: Float32Array | null }

/** What is known about each audio file by its reference. Components draw from this; the mixer plays from `bufferOf`. */
export const useTracks = create<Record<string, TrackInfo>>(() => ({}));

const buffers = new Map<string, AudioBuffer>();
const loading = new Map<string, Promise<AudioBuffer | null>>();

/** Decoding needs no sound card and no click first, so it runs on an offline context. */
const decoder = (): OfflineAudioContext => new OfflineAudioContext(2, 1, RATE);

export async function decode(file: Blob): Promise<AudioBuffer> {
  const bytes = await file.arrayBuffer();
  // Safari's older callback form is the one every browser still answers.
  return new Promise<AudioBuffer>((resolve, reject) => { void decoder().decodeAudioData(bytes, resolve, e => reject(e ?? new Error('Not audio')))?.catch?.(reject); });
}

function peaksOf(buffer: AudioBuffer): Float32Array {
  const step = buffer.sampleRate / PEAKS_PER_SECOND;
  const count = Math.max(1, Math.ceil(buffer.length / step));
  const peaks = new Float32Array(count);
  let top = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < count; i++) {
      let peak = peaks[i]!;
      const end = Math.min(data.length, Math.floor((i + 1) * step));
      for (let j = Math.floor(i * step); j < end; j += 4) { const v = Math.abs(data[j]!); if (v > peak) peak = v; }
      peaks[i] = peak;
      if (peak > top) top = peak;
    }
  }
  // Drawn against the track's own loudest moment, so a quiet recording still shows its shape.
  if (top > 0) for (let i = 0; i < count; i++) peaks[i] = peaks[i]! / top;
  return peaks;
}

/** Makes a decoded track known under its reference (a file that was just picked). */
export function remember(ref: string, buffer: AudioBuffer): void {
  buffers.set(ref, buffer);
  loading.set(ref, Promise.resolve(buffer));
  useTracks.setState({ [ref]: { state: 'ready', duration: buffer.duration, peaks: peaksOf(buffer) } });
}

/** The server's drawing of a track's sound, so the timeline can show it before the file itself has been fetched and decoded. */
async function serverPeaks(ref: string): Promise<{ peaks: Float32Array; duration: number } | null> {
  const path = waveformOf(ref);
  if (!path) return null;
  try {
    const res = await fetch(api.mediaUrl(path));
    if (!res.ok) return null;
    const wave = await res.json() as { perSecond?: number; peaks?: number[] };
    if (!Array.isArray(wave.peaks) || !wave.peaks.length || !(Number(wave.perSecond) > 0)) return null;
    const per = Number(wave.perSecond), duration = wave.peaks.length / per;
    // Brought to the rate the timeline draws at, keeping the loudest moment of each slice.
    const count = Math.max(1, Math.ceil(duration * PEAKS_PER_SECOND));
    const peaks = new Float32Array(count);
    wave.peaks.forEach((v, i) => { const k = Math.min(count - 1, Math.floor((i / per) * PEAKS_PER_SECOND)); if (v > peaks[k]!) peaks[k] = v; });
    return { peaks, duration };
  } catch {
    return null;
  }
}

/** Fetches and decodes a track once. Resolves to null when the file is not there. */
export function loadTrack(ref: string): Promise<AudioBuffer | null> {
  const known = loading.get(ref);
  if (known) return known;
  useTracks.setState({ [ref]: { state: 'loading', duration: 0, peaks: null } });
  void serverPeaks(ref).then(drawn => {
    if (drawn && useTracks.getState()[ref]?.state === 'loading') useTracks.setState({ [ref]: { state: 'loading', ...drawn } });
  });
  const work = (async () => {
    try {
      const blob = await audioStore.blob(ref);
      if (!blob) throw new Error('Not here');
      const buffer = await decode(blob);
      remember(ref, buffer);
      return buffer;
    } catch {
      useTracks.setState({ [ref]: { state: 'missing', duration: 0, peaks: null } });
      return null;
    }
  })();
  loading.set(ref, work);
  return work;
}

/** A track's file is gone for good (it was deleted): forget what was decoded from it. */
export function forget(ref: string): void {
  buffers.delete(ref);
  loading.delete(ref);
  useTracks.setState(s => { const next = { ...s }; delete next[ref]; return next; }, true);
}

export const bufferOf = (ref: string | undefined): AudioBuffer | null => (ref ? buffers.get(ref) ?? null : null);

const effects = new Map<SfxId, AudioBuffer>();

/** A built-in sound effect as a buffer: the very samples the export will use. */
export function sfxBuffer(id: SfxId): AudioBuffer {
  let buffer = effects.get(id);
  if (!buffer) {
    const samples = renderSfx(SFX[id], RATE);
    buffer = new AudioBuffer({ length: samples.length, sampleRate: RATE, numberOfChannels: 1 });
    buffer.getChannelData(0).set(samples);
    effects.set(id, buffer);
  }
  return buffer;
}

/**
 * A short, calm tune made in the browser, as a WAV file: slow chords with a soft pulse.
 * It lets the Music step be tried (and checked) without any audio file in the project.
 */
export async function sampleTune(seconds = 16): Promise<File> {
  const ctx = new OfflineAudioContext(1, Math.round(seconds * RATE), RATE);
  const chords = [[220, 277.18, 329.63], [196, 246.94, 293.66], [174.61, 220, 261.63], [196, 246.94, 329.63]];
  const bar = seconds / 8;
  for (let i = 0; i < 8; i++) {
    const at = i * bar;
    for (const freq of chords[i % chords.length]!) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.2, at + 0.08);
      gain.gain.linearRampToValueAtTime(0.11, at + bar * 0.6);
      gain.gain.linearRampToValueAtTime(0, at + bar);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + bar);
    }
  }
  const rendered = await ctx.startRendering();
  return new File([wavBytes([rendered.getChannelData(0)], RATE).buffer as ArrayBuffer], 'Sample tune.wav', { type: 'audio/wav' });
}
