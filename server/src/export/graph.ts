import type { Matrix } from '../media/probe';
import type { Frame, FrameRange } from './frame';
import type { GraphicLayer } from './graphics';
import { MATRIX, lookFilters, lookStep } from './look';

export interface GraphPlan {
  ranges: FrameRange[];
  /** Frame rate as ffmpeg text, e.g. "30" or "30000/1001", and as a number. */
  rate: { fps: number; text: string };
  hasAudio: boolean;
  frame: Frame;
  /** The look's colour table (from `writeLook`), as a path ffmpeg can read from its working folder. Null for no look. */
  look: string | null;
  /** How the picture's stored values turn into red, green and blue. */
  matrix: Matrix;
  /** Brand graphics in drawing order (from `renderGraphics`). Run `i` is ffmpeg's input number `i + 1`. */
  graphics?: GraphicLayer[];
  /** Captions file and fonts folder, as paths ffmpeg can read from its working folder. Null for no captions. */
  captions: { file: string; fontsDir: string } | null;
  /** For a bright-range (HDR) source: an addition to the `scale` filter, and the filters that follow it. From `media/colour`. */
  sdr?: { scale: string; filters: string[] };
}

export interface Graph { text: string; video: string; audio: string | null }

const n6 = (n: number): string => n.toFixed(6);

/**
 * Stage 1 of every export: keep only the kept stretches and join them.
 * Picture is put on an even frame grid and cut by frame number; sound is cut at the same instants,
 * with a 4 ms fade either side of each join so a cut never clicks.
 */
function cutStage(plan: GraphPlan): string[] {
  const { ranges, rate } = plan;
  const n = ranges.length;
  const list = (name: string) => ranges.map((_, i) => `[${name}${i}]`).join('');
  const lines = [`[0:v:0]fps=${rate.text}:start_time=0,setsar=1,split=${n}${list('vs')}`];
  ranges.forEach((r, i) => lines.push(`[vs${i}]trim=start_frame=${r.from}:end_frame=${r.to},setpts=PTS-STARTPTS[v${i}]`));
  if (plan.hasAudio) {
    // Sound is made stereo here (a phone's mono, a camera's 5.1) and starts at the same instant as the picture.
    lines.push(`[0:a:0]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=${n}${list('as')}`);
    ranges.forEach((r, i) => {
      const seconds = (r.to - r.from) / rate.fps;
      const fades = n > 1 ? `,afade=t=in:d=0.004,afade=t=out:st=${n6(seconds - 0.004)}:d=0.004` : '';
      lines.push(`[as${i}]atrim=start=${n6(r.from / rate.fps)}:end=${n6(r.to / rate.fps)},asetpts=PTS-STARTPTS${fades}[a${i}]`);
    });
  }
  const joined = ranges.map((_, i) => `[v${i}]${plan.hasAudio ? `[a${i}]` : ''}`).join('');
  lines.push(`${joined}concat=n=${n}:v=1:a=${plan.hasAudio ? 1 : 0}[vcut]${plan.hasAudio ? '[acut]' : ''}`);
  return lines;
}

/**
 * Size and colour, in order: the middle of the picture when the shape changes, the size, bright-range to ordinary colour,
 * then the look. The look works on full-range red, green and blue; the one `scale` filter that sizes the picture also
 * hands those over, so the picture is never scaled twice.
 */
function sizeAndLook(plan: GraphPlan): string[] {
  const { frame, sdr, look } = plan;
  const crop = frame.crop ? [`crop=${frame.crop.width}:${frame.crop.height}${frame.crop.x === undefined ? '' : `:${frame.crop.x}:${frame.crop.y ?? 0}`}`] : [];
  const scale = `scale=${frame.width}:${frame.height}:flags=lanczos`;
  if (sdr) {
    // A bright-range picture is already red, green and blue while its own table is applied; the look follows straight after.
    const at = sdr.filters.findIndex(f => f.startsWith('lut3d='));
    const filters = look ? [...sdr.filters.slice(0, at + 1), lookStep(look), ...sdr.filters.slice(at + 1)] : sdr.filters;
    return [...crop, scale + sdr.scale, ...filters];
  }
  if (!look) return [...crop, scale];
  const l = lookFilters(look, plan.matrix);
  return [...crop, scale + l.scaleOptions, ...l.filters];
}

/**
 * Brand graphics: each is one or two short runs of see-through pictures laid over the video between two frames.
 * The pictures are brought to the video's own colour numbers first, so a brand colour comes out as drawn.
 */
function graphicsStage(plan: GraphPlan, from: string, to: string): string[] {
  const layers = plan.graphics ?? [];
  const { fps } = plan.rate;
  const m = MATRIX[plan.matrix].scale;
  const lines: string[] = [];
  layers.forEach((g, i) => {
    const last = i === layers.length - 1;
    // Half a frame early on both sides, so a rounding hair in a frame's time cannot move the graphic by a frame.
    const on = `gte(t,${n6((g.from - 0.5) / fps)})${g.to === null ? '' : `*lt(t,${n6((g.to - 0.5) / fps)})`}`;
    lines.push(`[${i + 1}:v]setpts=PTS-STARTPTS+${n6(g.from / fps)}/TB,scale=out_color_matrix=${m}:out_range=tv,format=yuva420p[gfx${i}]`);
    lines.push(`[${i === 0 ? from : `vg${i}`}][gfx${i}]overlay=x=${g.x}:y=${g.y}:format=yuv420:eof_action=${g.hold ? 'repeat' : 'pass'}:enable='${on}'[${last ? to : `vg${i + 1}`}]`);
  });
  return lines;
}

/** The picture after the cut: size and look, then graphics, then captions on top of everything. */
function pictureStage(plan: GraphPlan): string[] {
  const captions = plan.captions ? [`subtitles=${plan.captions.file}:fontsdir=${plan.captions.fontsDir}`] : [];
  const sized = sizeAndLook(plan);
  if (!plan.graphics?.length) return [`[vcut]${[...sized, ...captions, 'format=yuv420p'].join(',')}[vout]`];
  return [
    `[vcut]${[...sized, 'format=yuv420p'].join(',')}[vpic]`,
    ...graphicsStage(plan, 'vpic', 'vgfx'),
    `[vgfx]${[...captions, 'format=yuv420p'].join(',')}[vout]`,
  ];
}

/** Sound stages after the cut, in order. */
function soundStages(): string[][] {
  return [
    // Stage 2: voice clean-up goes here.
    // MUSIC SLOT: music and sound effects are mixed in here, before the loudness step. The level line for music under
    // speech comes from shared/src/audio.ts (`DUCK`, `speechRegionsOut` and the envelope built from them), so the export
    // and the preview use the same numbers. Uploaded music files sit in the project folder (`POST /api/projects/:id/audio`).
    // Not built yet: an export today carries the video's own sound only.
    ['loudnorm=I=-16:TP=-1.5:LRA=11', 'aresample=48000'],
  ];
}

/** The whole filter graph for one export, built from the plan alone. */
export function buildGraph(plan: GraphPlan): Graph {
  const lines = cutStage(plan);
  lines.push(...pictureStage(plan));
  if (plan.hasAudio) lines.push(`[acut]${soundStages().flat().join(',')}[aout]`);
  return { text: lines.join(';\n'), video: '[vout]', audio: plan.hasAudio ? '[aout]' : null };
}
