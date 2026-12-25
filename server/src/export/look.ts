import fs from 'node:fs/promises';
import path from 'node:path';
import { isPlainLook, keptRanges, lookCube, measureCorrection, resolveLook, type Correction, type Look, type Project, type SavedLook } from '@bmv/shared';
import { config } from '../config';
import { ffmpeg } from '../media/ffmpeg';
import type { Matrix } from '../media/probe';

/**
 * The look at export is the very formula the preview draws (`shared/src/look.ts`), written out as a 3D colour table
 * and applied by ffmpeg's `lut3d` on full-range red, green and blue. Nothing about the look is worked out here.
 */

/** Points along each side of the table. Between points ffmpeg draws straight lines; 65 keeps that within a quarter of one level of 255. */
export const CUBE_SIZE = 65;
export const LOOK_FILE = 'look.cube';

/** The names ffmpeg's `scale` filter uses for each matrix, and the name written into the finished file. */
export const MATRIX = { bt709: { scale: 'bt709', tag: 'bt709' }, bt601: { scale: 'bt601', tag: 'smpte170m' } } as const;

/** The look's table as text, or null when the look changes nothing. */
export function lookTable(look: Look, looks: SavedLook[]): string | null {
  const params = resolveLook(look, looks);
  return isPlainLook(params) ? null : lookCube(params, CUBE_SIZE);
}

/** Writes the look's table into `dir` (the folder ffmpeg runs in). Returns its short name, or null when there is nothing to apply. */
export async function writeLook(look: Look, looks: SavedLook[], dir: string): Promise<string | null> {
  const table = lookTable(look, looks);
  if (!table) return null;
  await fs.writeFile(path.join(dir, LOOK_FILE), table);
  return LOOK_FILE;
}

/**
 * The look's filters for an ordinary picture. They follow the `scale` filter that sizes the picture, and that same
 * filter is told (through `scaleOptions`) to hand over red, green and blue, so size and colour change in one step.
 *
 * The picture is held as `bgr0` (one byte each, full range) while the table is applied. Measured on this Mac at 1080p,
 * it is the quick way that is also right: within 3.4 levels of 255 of the shared formula at worst and 0.9 on average,
 * at 2.5 times the speed of ffmpeg's "accurate" route (2.9 at worst, 0.8 on average). The quickest route of all,
 * `rgb24`, is out by 2.5 levels on average, which shows as a slight colour shift against the preview, so it is not used.
 */
export function lookFilters(file: string, matrix: Matrix): { scaleOptions: string; filters: string[] } {
  const m = MATRIX[matrix];
  return {
    scaleOptions: `:in_color_matrix=${m.scale}`,
    filters: [
      'format=bgr0', lookStep(file),
      `scale=out_color_matrix=${m.scale}:out_range=tv`, 'format=yuv420p',
      `setparams=range=tv:colorspace=${m.tag}`,
    ],
  };
}

/** The table itself as one filter, for a picture that is already red, green and blue. */
export const lookStep = (file: string): string => `lut3d=file=${file}:interp=tetrahedral`;

const MEASURE_WIDTH = 64, MEASURE_FRAMES = 5;

/** Evenly spread moments of the kept video, as source times. The browser picks the same ones (web/src/look/correction.ts). */
export function measureTimes(p: Project): number[] {
  const duration = p.media?.duration ?? 0;
  const kept = keptRanges(p.cuts, duration);
  const total = kept.reduce((sum, r) => sum + r.end - r.start, 0);
  if (!total) return [];
  return Array.from({ length: MEASURE_FRAMES }, (_, i) => {
    let left = ((i + 0.5) / MEASURE_FRAMES) * total;
    for (const r of kept) { if (left <= r.end - r.start) return r.start + left; left -= r.end - r.start; }
    return duration / 2;
  });
}

/**
 * "Correct the footage", measured on the server: five small frames of the light copy, spread across the kept video,
 * through the shared `measureCorrection`. Used when the document asks for a correction but the browser never measured one.
 */
export async function measureProject(p: Project, matrix: Matrix): Promise<Correction | null> {
  const media = p.media;
  if (!media) return null;
  const height = Math.max(2, Math.round((MEASURE_WIDTH * media.height) / Math.max(1, media.width)));
  const frames: Buffer[] = [];
  for (const t of measureTimes(p)) {
    const parts: Buffer[] = [];
    await ffmpeg([
      '-ss', t.toFixed(3), '-i', path.join(config.mediaDir, media.proxy), '-frames:v', '1',
      '-vf', `scale=${MEASURE_WIDTH}:${height}:flags=bilinear+accurate_rnd+full_chroma_int:in_color_matrix=${MATRIX[matrix].scale},format=rgba`, '-f', 'rawvideo', 'pipe:1',
    ], { onData: chunk => parts.push(chunk) }).catch(() => null);
    const frame = Buffer.concat(parts);
    if (frame.length === MEASURE_WIDTH * height * 4) frames.push(frame);
  }
  return frames.length ? measureCorrection(frames) : null;
}
