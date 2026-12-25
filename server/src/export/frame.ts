import { exportCrop, exportSize, type ExportSettings, type Media, type Project, type Range, type Shape } from '@bmv/shared';

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

export interface Frame {
  /** The part of the source picture to keep, when the shape changes. Without `x` and `y` it is the middle. */
  crop: { width: number; height: number; x?: number; y?: number } | null;
  width: number;
  height: number;
}

const SHAPES: Record<string, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1 };

/** The size of the finished video. `height` in the settings means "1080p": the short side. Never scaled up. */
export function frameOf(media: Media, settings: ExportSettings): Frame {
  const shape = SHAPES[settings.aspect];
  let w = media.width, h = media.height, crop: Frame['crop'] = null;
  if (shape && Math.abs(w / h - shape) > 0.01) {
    if (w / h > shape) w = h * shape; else h = w / shape;
    crop = { width: even(w), height: even(h) };
    // Where the person framed the picture (`cropX`, `cropY`; the same rule as `cropPosition` in shared). The middle needs no numbers.
    const at = settings.followFace ? { x: 0.5, y: 0.5 } : { x: clamp01(settings.cropX ?? 0.5), y: clamp01(settings.cropY ?? 0.5) };
    if (at.x !== 0.5 || at.y !== 0.5) {
      crop.x = Math.floor(((media.width - crop.width) * at.x) / 2) * 2;
      crop.y = Math.floor(((media.height - crop.height) * at.y) / 2) * 2;
    }
  }
  const scale = Math.min(1, settings.height / Math.min(w, h));
  return { crop, width: even(w * scale), height: even(h * scale) };
}

/**
 * The finished video for one of the three shapes: the part of the recording the shared `exportCrop` keeps
 * (with the person's own framing), made exactly the size the shared `exportSize` gives.
 */
export function shapeFrame(p: Pick<Project, 'export'> & { media: Media }, shape: Shape, height: number): Frame {
  const { media } = p;
  const rect = exportCrop(p, shape)!;
  const down = (n: number): number => Math.max(2, Math.floor(n / 2) * 2);
  const width = Math.min(even(rect.w), down(media.width)), tall = Math.min(even(rect.h), down(media.height));
  const whole = width >= down(media.width) && tall >= down(media.height);
  const at = (n: number, room: number): number => Math.min(Math.max(0, room), Math.max(0, Math.floor(n / 2) * 2));
  return {
    crop: whole ? null : { width, height: tall, x: at(rect.x, media.width - width), y: at(rect.y, media.height - tall) },
    ...exportSize(shape, height),
  };
}

const COMMON_RATES: [number, string][] = [[23.976, '24000/1001'], [24, '24'], [25, '25'], [29.97, '30000/1001'], [30, '30'], [50, '50'], [59.94, '60000/1001'], [60, '60']];

/** The frame rate as ffmpeg wants it, snapped to a standard rate when it is one. */
export function rateOf(fps: number): { fps: number; text: string } {
  const common = COMMON_RATES.find(([r]) => Math.abs(r - fps) < 0.02);
  if (!common) return { fps, text: String(fps) };
  const [n, d] = common[1].split('/').map(Number);
  return { fps: n! / (d ?? 1), text: common[1] };
}

/** A kept stretch as whole frames: [from, to). */
export interface FrameRange { from: number; to: number }

/**
 * Kept stretches of time, moved onto whole frames. Picture and sound are then cut at the very same instants,
 * so they cannot drift apart however many cuts there are. Rounding is carried forward so the total length stays right.
 */
export function frameRanges(kept: Range[], fps: number): FrameRange[] {
  const out: FrameRange[] = [];
  let wanted = 0, made = 0;
  for (const r of kept) {
    wanted += r.end - r.start;
    const from = Math.max(Math.round(r.start * fps), out[out.length - 1]?.to ?? 0);
    const frames = Math.round(wanted * fps) - made;
    if (frames <= 0) continue;
    out.push({ from, to: from + frames });
    made += frames;
  }
  return out;
}
