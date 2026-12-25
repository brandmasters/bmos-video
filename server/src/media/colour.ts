import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import type { Hdr } from './probe';

/**
 * Phones film in a bright range (HDR) that an ordinary screen and an ordinary MP4 cannot show: untouched, the picture
 * comes out grey and washed. This bundled ffmpeg has no ready-made converter for it, so the server writes its own
 * colour table once (a 3D LUT) and ffmpeg's `lut3d` applies it. In: the file's own values. Out: ordinary (BT.709) colour.
 */
const SIZE = 49;
/** Paper white in nits; everything is measured against it. */
const WHITE = 203;
/** Up to this share of full brightness the picture is left as filmed; above it, highlights are rolled off softly. */
const KNEE = 0.6;

const hlgToScene = (v: number): number => (v <= 0.5 ? (v * v) / 3 : (Math.exp((v - 0.55991073) / 0.17883277) + 0.28466892) / 12);

function pqToNits(v: number): number {
  const m1 = 2610 / 16384, m2 = (2523 / 4096) * 128, c1 = 3424 / 4096, c2 = (2413 / 4096) * 32, c3 = (2392 / 4096) * 32;
  const p = Math.pow(Math.max(v, 0), 1 / m2);
  return 10000 * Math.pow(Math.max(p - c1, 0) / (c2 - c3 * p), 1 / m1);
}

const rolloff = (x: number): number => (x <= KNEE ? x : KNEE + (1 - KNEE) * Math.tanh((x - KNEE) / (1 - KNEE)));

/** One colour of the file (0..1 each, wide BT.2020 colour) as ordinary screen colour (0..1 each). */
export function toSdr(kind: Hdr, r: number, g: number, b: number): [number, number, number] {
  let rgb: number[];
  if (kind === 'hlg') {
    const scene = [hlgToScene(r), hlgToScene(g), hlgToScene(b)];
    const y = 0.2627 * scene[0]! + 0.678 * scene[1]! + 0.0593 * scene[2]!;
    // The standard's own step from what the camera saw to what a 1000-nit screen shows, then measured against paper white.
    const gain = (Math.pow(Math.max(y, 1e-6), 0.2) * 1000) / WHITE;
    rgb = scene.map(v => v * gain);
  } else {
    rgb = [pqToNits(r) / WHITE, pqToNits(g) / WHITE, pqToNits(b) / WHITE];
  }
  const top = Math.max(...rgb, 1e-6);
  const scale = rolloff(top) / top;
  const [R, G, B] = rgb.map(v => v * scale) as [number, number, number];
  // Wide colour to ordinary colour, then the ordinary screen curve.
  const narrow = [
    1.6605 * R - 0.5876 * G - 0.0728 * B,
    -0.1246 * R + 1.1329 * G - 0.0083 * B,
    -0.0182 * R - 0.1006 * G + 1.1187 * B,
  ];
  return narrow.map(v => Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.4)) as [number, number, number];
}

function cube(kind: Hdr): string {
  const lines = [`LUT_3D_SIZE ${SIZE}`];
  for (let b = 0; b < SIZE; b++) for (let g = 0; g < SIZE; g++) for (let r = 0; r < SIZE; r++) {
    lines.push(toSdr(kind, r / (SIZE - 1), g / (SIZE - 1), b / (SIZE - 1)).map(v => v.toFixed(5)).join(' '));
  }
  return lines.join('\n') + '\n';
}

const lutsDir = (): string => path.join(config.mediaDir, 'luts');

/**
 * The filters that turn a bright-range picture into an ordinary one, to follow a `scale` filter.
 * `cwd` is the folder ffmpeg runs in: the table is named from there, so no folder name can upset the filter text.
 * For an ordinary file this is an empty list.
 */
export async function sdrFilters(hdr: Hdr | null, cwd: string): Promise<string[]> {
  if (!hdr) return [];
  const file = path.join(lutsDir(), `${hdr}-to-sdr-v1.cube`);
  if (!(await fs.stat(file).catch(() => null))) {
    await fs.mkdir(lutsDir(), { recursive: true });
    await fs.writeFile(`${file}.${process.pid}.tmp`, cube(hdr));
    await fs.rename(`${file}.${process.pid}.tmp`, file);
  }
  const relative = path.relative(cwd, file).split(path.sep).join('/');
  return [
    'format=gbrp10le', `lut3d=file=${relative}:interp=tetrahedral`,
    'scale=out_color_matrix=bt709:out_range=tv', 'format=yuv420p', 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709',
  ];
}

/** Added to the `scale` filter in front of `sdrFilters`, so the file's wide colour is read the right way. */
export const hdrScaleOptions = (hdr: Hdr | null): string => (hdr ? ':in_color_matrix=bt2020' : '');
