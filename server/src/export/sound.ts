import fs from 'node:fs/promises';
import path from 'node:path';
import {
  clipEnd, duckEnvelope, musicGainAt, renderSfx, sfxRecipe, speechRegionsOut, wavBytes,
  type AudioClip, type EnvelopePoint, type Project,
} from '@bmv/shared';
import { config } from '../config';
import { ffprobe } from '../media/ffmpeg';

/**
 * Sound in the finished file: the video's own sound (cleaned when asked), music with its level line, sound effects,
 * and one loudness for the whole mix. Every number that decides how it sounds comes from `shared/`:
 * where speech is, how far the music goes down under it, the fades, where in its file a clip is, the effects' samples.
 */

export const MIX_RATE = 48000;
/** The music's level line is written out this many times a second and drawn smoothly between by ffmpeg. */
export const GAIN_RATE = 2000;

const n6 = (n: number): string => n.toFixed(6);
const db = (level: number): number => Math.pow(10, level / 20);

// ---------- the voice ----------

/**
 * "Clean voice" in the finished file. The middle three are the preview's own chain (`VOICE_CHAIN` in web/src/audio/voice.ts;
 * a test holds the two together). In front of them the export does what the preview cannot: it takes steady noise
 * (hiss, air conditioning, a fan) down by `denoise.reduction` dB. That is deliberately mild: more makes speech sound watery.
 */
export const VOICE = {
  denoise: { reduction: 10, floor: -50 },
  highpass: { frequency: 80, q: 0.7 },
  compressor: { threshold: -20, knee: 10, ratio: 2, attack: 0.01, release: 0.2 },
  presence: { frequency: 3500, gain: 3, q: 0.9 },
  /** The browser's compressor adds its own make-up gain (about 2x with these numbers) and the preview multiplies that by this. */
  makeup: 0.63,
} as const;

export function voiceFilters(): string[] {
  const { denoise, highpass, compressor: c, presence } = VOICE;
  return [
    // Noise is tracked as it changes, so a fan that starts half way is still found.
    `afftdn=nr=${denoise.reduction}:nf=${denoise.floor}:tn=1`,
    `highpass=f=${highpass.frequency}:t=q:w=${highpass.q}`,
    `acompressor=threshold=${n6(db(c.threshold))}:ratio=${c.ratio}:attack=${c.attack * 1000}:release=${c.release * 1000}:knee=${n6(db(c.knee))}:makeup=${n6(2 * VOICE.makeup)}`,
    `equalizer=f=${presence.frequency}:t=q:w=${presence.q}:g=${presence.gain}`,
  ];
}

// ---------- music and sound effects ----------

/**
 * A music clip's whole level (`musicGainAt`: its own level, its fade, the lowering under speech) as a line of numbers,
 * `rate` a second, from the start of the video to a little past its end. Before the clip starts and after it ends the
 * line simply carries on level, so it has no jumps: the clip's own edges are cut on the music itself, to the sample.
 */
export function gainLine(clip: AudioClip, duck: EnvelopePoint[], out: number, rate: number = GAIN_RATE): Float32Array {
  const end = clipEnd(clip, out);
  const last = Math.max(clip.startOut, end - 1e-6);
  const line = new Float32Array(Math.ceil(out * rate) + rate);
  for (let k = 0; k < line.length; k++) {
    const t = Math.min(Math.max(k / rate, clip.startOut), last);
    line[k] = musicGainAt(clip, t, duck, out);
  }
  return line;
}

export interface SoundInput { args: string[] }

interface MusicPart { clip: AudioClip; input: number; gain: number; mono: boolean; length: number }
interface SfxPart { clip: AudioClip; input: number }

export interface SoundMix {
  /** Extra ffmpeg inputs, in order. The first is input number `first` of the run that uses them. */
  inputs: SoundInput[];
  /** Files written into the project folder for this export; removed when it is done. */
  work: string[];
  music: MusicPart[];
  sfx: SfxPart[];
  /** Clips that could not be used, in plain words (a music file that is not on the server). */
  leftOut: string[];
}

export const SOUND_WORK = /^(gain-\d+\.f32|sfx-\d+\.wav)$/;

/** The music file as ffmpeg should open it from the project folder, or null when it is not a file in the media folder. */
async function musicFile(clip: AudioClip, dir: string): Promise<{ file: string; mono: boolean } | null> {
  if (!clip.file || /^[a-z]+:/i.test(clip.file)) return null;
  const full = path.resolve(config.mediaDir, clip.file);
  if (!full.startsWith(config.mediaDir + path.sep)) return null;
  try {
    const raw = JSON.parse(await ffprobe(['-print_format', 'json', '-select_streams', 'a:0', '-show_streams', full])) as { streams?: { channels?: number }[] };
    if (!raw.streams?.length) return null;
    return { file: path.relative(dir, full).split(path.sep).join('/'), mono: raw.streams[0]!.channels === 1 };
  } catch {
    return null;
  }
}

/**
 * Gets music and sound effects ready for one export: writes each music clip's level line and each effect's samples
 * into `dir`, and lists them as ffmpeg inputs. `seconds` is the finished video's length.
 */
export async function prepareSound(p: Project, dir: string, seconds: number): Promise<SoundMix> {
  const mix: SoundMix = { inputs: [], work: [], music: [], sfx: [], leftOut: [] };
  const add = (args: string[]): number => mix.inputs.push({ args }) - 1;
  const write = async (name: string, bytes: Uint8Array): Promise<string> => { mix.work.push(name); await fs.writeFile(path.join(dir, name), bytes); return name; };
  const duck = duckEnvelope(speechRegionsOut(p));

  for (const clip of p.audio) {
    const length = clipEnd(clip, seconds) - clip.startOut;
    if (clip.kind === 'music') {
      if (length <= 0.001 || !(clip.volume > 0)) continue;
      const found = await musicFile(clip, dir);
      if (!found) { mix.leftOut.push(clip.name); continue; }
      const input = add([...(clip.loop ? ['-stream_loop', '-1'] : []), '-i', found.file]);
      const line = gainLine(clip, duck, seconds);
      const name = await write(`gain-${mix.music.length}.f32`, new Uint8Array(line.buffer, line.byteOffset, line.byteLength));
      mix.music.push({ clip, input, gain: add(['-f', 'f32le', '-ar', String(GAIN_RATE), '-ac', '1', '-i', name]), mono: found.mono, length });
    } else {
      const recipe = sfxRecipe(clip.sfx);
      if (!recipe || clip.startOut >= seconds || !(clip.volume > 0)) continue;
      const name = await write(`sfx-${mix.sfx.length}.wav`, wavBytes([renderSfx(recipe, MIX_RATE)], MIX_RATE));
      mix.sfx.push({ clip, input: add(['-i', name]) });
    }
  }
  return mix;
}

/** One channel to both sides at full level, as a browser plays a one-channel sound. (ffmpeg's own way takes 3 dB off.) */
const BOTH_SIDES = 'pan=stereo|c0=c0|c1=c0';
const STEREO = 'aformat=sample_fmts=fltp:channel_layouts=stereo';
const samples = (seconds: number): number => Math.max(0, Math.round(seconds * MIX_RATE));

/**
 * The filter lines that lay music and effects over the voice. `voice` is the label of the video's own sound
 * (already stereo, 48 kHz), `first` the ffmpeg input number of `mix.inputs[0]`. Ends in `[to]`, exactly as long as the voice.
 */
export function mixLines(mix: SoundMix, first: number, voice: string, to: string): string[] {
  const lines: string[] = [];
  const parts: string[] = [];
  mix.music.forEach((m, i) => {
    const offset = Math.max(0, m.clip.offset ?? 0), at = samples(m.clip.startOut);
    // The clip's own stretch of its file, moved to its place in the video, then multiplied by its level line.
    lines.push(`[${first + m.input}:a:0]aresample=${MIX_RATE},${m.mono ? BOTH_SIDES : STEREO},aformat=sample_fmts=fltp,atrim=start=${n6(offset)}:end=${n6(offset + m.length)},asetpts=PTS-STARTPTS,adelay=delays=${at}S|${at}S[mraw${i}]`);
    lines.push(`[${first + m.gain}:a:0]aresample=${MIX_RATE},${BOTH_SIDES},aformat=sample_fmts=fltp[mgain${i}]`);
    lines.push(`[mraw${i}][mgain${i}]amultiply[mus${i}]`);
    parts.push(`[mus${i}]`);
  });
  mix.sfx.forEach((s, i) => {
    const at = samples(s.clip.startOut);
    lines.push(`[${first + s.input}:a:0]aresample=${MIX_RATE},${BOTH_SIDES},aformat=sample_fmts=fltp,volume=${n6(s.clip.volume)},adelay=delays=${at}S|${at}S[sfx${i}]`);
    parts.push(`[sfx${i}]`);
  });
  if (!parts.length) return [`[${voice}]anull[${to}]`];
  // Plain adding: nothing is turned down to make room. The voice comes first and decides the length.
  lines.push(`[${voice}]${parts.join('')}amix=inputs=${parts.length + 1}:duration=first:dropout_transition=0:normalize=0[${to}]`);
  return lines;
}

// ---------- one loudness for the whole mix ----------

/** Streaming loudness, as the platforms ask for it. The ceiling leaves room for what AAC adds to the peaks. */
export const LOUDNESS = { target: -16, truePeak: -1.5, ceiling: -2.2, quiet: -60, most: 30 } as const;

export interface Loudness { integrated: number; truePeak: number }

/** The filter that measures; it reports when the sound ends (`readLoudness`). */
export const METER = 'ebur128=peak=true:framelog=verbose';

/** Reads the summary ffmpeg's loudness meter writes at the end of a run. Null when there was nothing to measure. */
export function readLoudness(log: string): Loudness | null {
  const summary = log.slice(log.lastIndexOf('Summary:'));
  const i = /\bI:\s*(-?[\d.]+|-?inf|nan)\s*LUFS/i.exec(summary), peak = /\bPeak:\s*(-?[\d.]+|-?inf|nan)\s*dBFS/i.exec(summary);
  if (!i || !peak) return null;
  const num = (s: string) => (/inf|nan/i.test(s) ? -Infinity : Number(s));
  return { integrated: num(i[1]!), truePeak: num(peak[1]!) };
}

/** The last filters of the sound: one steady gain, and a limiter only when the loudest moments would otherwise go over. */
export function levelFilters(gainDb: number, limit: boolean): string[] {
  const gain = `volume=${gainDb.toFixed(2)}dB`;
  if (!limit) return [gain];
  // The limiter looks at four times as many samples, so the peaks between samples are caught too.
  return [gain, `aresample=${MIX_RATE * 4}`, `alimiter=limit=${n6(db(LOUDNESS.ceiling))}:attack=5:release=60:level=false`, `aresample=${MIX_RATE}`];
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/**
 * Finds the last filters that bring the whole mix to the target loudness with its peaks under the ceiling.
 * `measure` runs the mix with the given filters on the end and says how loud it came out.
 * One steady gain is used whenever that is enough (the mix keeps its own dynamics, and the music its exact level line);
 * when peaks would go over, a limiter holds them and the gain is trimmed once for what the limiter took.
 */
export async function balance(measure: (last: string[]) => Promise<Loudness | null>): Promise<{ filters: string[]; before: Loudness | null; gainDb: number; limited: boolean }> {
  const before = await measure([]);
  if (!before || !(before.integrated > LOUDNESS.quiet)) return { filters: [], before, gainDb: 0, limited: false };
  let gainDb = clamp(LOUDNESS.target - before.integrated, -LOUDNESS.most, LOUDNESS.most);
  if (before.truePeak + gainDb <= LOUDNESS.ceiling) return { filters: levelFilters(gainDb, false), before, gainDb, limited: false };
  const held = await measure(levelFilters(gainDb, true));
  if (held && held.integrated > LOUDNESS.quiet) gainDb += clamp(LOUDNESS.target - held.integrated, -3, 3);
  return { filters: levelFilters(gainDb, true), before, gainDb, limited: true };
}
