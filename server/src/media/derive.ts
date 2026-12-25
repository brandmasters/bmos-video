import fs from 'node:fs/promises';
import path from 'node:path';
import { hdrScaleOptions, sdrFilters } from './colour';
import { ffmpeg } from './ffmpeg';
import type { Hdr, Matrix, Probe } from './probe';

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

type Progress = (fraction: number) => void;

/**
 * Sound as every later step needs it: starting at the same instant as the picture. In many files the sound starts
 * a little late; without this every word time would be early by that much.
 */
export const FROM_ZERO = 'aresample=async=1:first_pts=0';

/**
 * The light copy the browser plays: H.264 at 720p or smaller, stereo AAC, a keyframe every second, ready to stream.
 * Phone video filmed sideways is turned upright (ffmpeg does it from the file's own note), and bright-range (HDR)
 * or 10-bit pictures are brought to ordinary colour, which every browser can show.
 * The copy also says which colour matrix its numbers use (`matrix`), so the browser does not have to guess.
 */
export async function makeProxy(source: string, out: string, info: Probe, onProgress: Progress, hdr: Hdr | null = null, matrix: Matrix | null = null): Promise<void> {
  const h = even(Math.min(720, info.height));
  const w = even((info.width * h) / info.height);
  const gop = String(Math.max(1, Math.round(info.fps)));
  const cwd = path.dirname(out);
  const picture = [`scale=${w}:${h}${hdrScaleOptions(hdr)}`, ...(await sdrFilters(hdr, cwd)), 'setsar=1'].join(',');
  await ffmpeg([
    '-i', source, '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', picture, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p',
    '-g', gop, '-keyint_min', gop, '-sc_threshold', '0',
    ...(matrix && !hdr ? ['-colorspace', matrix === 'bt709' ? 'bt709' : 'smpte170m'] : []),
    '-af', FROM_ZERO, '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', out,
  ], { onProgress, seconds: info.duration, cwd });
}

export const WAVEFORM_PER_SECOND = 50;
const WAVE_RATE = 8000;

/** What `waveform.json` holds. */
export interface Waveform {
  perSecond: number;
  /** 0..1, where 1 is this file's own loudest moment: a quiet recording draws as tall as a loud one. */
  peaks: number[];
  /** The loudest moment's true level, 0..1 of full scale. `peaks[i] * peak` is the level as recorded. */
  peak: number;
}

/**
 * Loudness peaks, 50 a second, drawn against the file's own loudest moment. The sound is read as it streams by, never held whole.
 * A file that is silent throughout (nothing above -60 dB) is left flat rather than blown up into noise.
 */
export async function makeWaveform(source: string, out: string, hasAudio: boolean): Promise<Waveform> {
  const raw: number[] = [];
  if (hasAudio) {
    const per = WAVE_RATE / WAVEFORM_PER_SECOND;
    let peak = 0, count = 0, odd: number | null = null;
    await ffmpeg(['-i', source, '-vn', '-map', '0:a:0', '-af', FROM_ZERO, '-ac', '1', '-ar', String(WAVE_RATE), '-f', 's16le', 'pipe:1'], {
      onData(chunk) {
        let i = 0;
        const sample = (lo: number, hi: number) => {
          const v = Math.abs(((hi << 8) | lo) << 16 >> 16) / 32768;
          if (v > peak) peak = v;
          if (++count === per) { raw.push(peak); peak = 0; count = 0; }
        };
        if (odd !== null && chunk.length) { sample(odd, chunk[0]!); odd = null; i = 1; }
        for (; i + 1 < chunk.length; i += 2) sample(chunk[i]!, chunk[i + 1]!);
        if (i < chunk.length) odd = chunk[i]!;
      },
    });
    if (count) raw.push(peak);
  }
  let top = 0;
  for (const v of raw) if (v > top) top = v;
  const scale = top > 0.001 ? 1 / top : 1;
  const wave: Waveform = { perSecond: WAVEFORM_PER_SECOND, peaks: raw.map(v => Math.round(Math.min(1, v * scale) * 1000) / 1000), peak: Math.round(top * 10000) / 10000 };
  await fs.writeFile(out, JSON.stringify(wave));
  return wave;
}

export interface Thumbs { thumbEvery: number; thumbCols: number; thumbW: number; thumbH: number }

/** One picture of small tiles for the timeline, plus one larger picture for the video's card. */
export async function makeThumbs(proxy: string, sprite: string, poster: string, info: Probe): Promise<Thumbs> {
  const thumbEvery = Math.max(1, Math.ceil(info.duration / 120));
  const thumbCols = 10, thumbW = 160;
  const thumbH = even((thumbW * info.height) / info.width);
  const rows = Math.ceil(Math.ceil(info.duration / thumbEvery) / thumbCols);
  // The light copy has a whole picture (keyframe) every second, and only those are read: a 20-minute video takes a second or two, not fifteen.
  // The pictures can run out a tile or two before the grid is full (the last second is rarely a whole one, and an uneven
  // frame rate ends early); the last picture is then repeated, so no tile is ever left black.
  await ffmpeg(['-skip_frame', 'nokey', '-i', proxy, '-vf', `fps=1/${thumbEvery}:start_time=0,scale=${thumbW}:${thumbH},tpad=stop=-1:stop_mode=clone,tile=${thumbCols}x${rows}`, '-frames:v', '1', '-q:v', '4', sprite]);
  await ffmpeg(['-ss', String(Math.min(1, info.duration / 2)), '-i', proxy, '-vf', `scale=${even((480 * info.width) / info.height)}:480`, '-frames:v', '1', '-q:v', '3', poster]);
  return { thumbEvery, thumbCols, thumbW, thumbH };
}

/** The sound alone, 16 kHz mono, for speech-to-text. */
export async function makeSpeechAudio(source: string, out: string, seconds: number, onProgress: Progress): Promise<void> {
  await ffmpeg(['-i', source, '-vn', '-map', '0:a:0', '-af', FROM_ZERO, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', out], { onProgress, seconds });
}
