import type { Matrix } from '../media/probe';
import type { Frame, FrameRange } from './frame';
import type { GraphicLayer } from './graphics';
import { MATRIX, lookFilters, lookStep } from './look';
import { mixLines, voiceFilters, type SoundMix } from './sound';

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
  /** Sound beyond the video's own. Without it the finished file carries the video's sound only. */
  sound?: {
    /** "Clean voice" is on. */
    clean: boolean;
    /** Music and sound effects (from `prepareSound`). */
    mix: SoundMix;
    /** The last filters: the loudness of the whole mix (from `balance`). */
    level: string[];
    /** Length of the finished video in seconds, for a video with no sound of its own. */
    seconds: number;
  };
}

export interface Graph { text: string; video: string; audio: string | null }

const n6 = (n: number): string => n.toFixed(6);

/**
 * Stage 1 of every export: keep only the kept stretches and join them.
 * Picture is put on an even frame grid and cut by frame number; sound is cut at the same instants,
 * with a 4 ms fade either side of each join so a cut never clicks.
 */
function cutStage(plan: GraphPlan, want: { picture: boolean; sound: boolean } = { picture: true, sound: plan.hasAudio }): string[] {
  const { ranges, rate } = plan;
  const n = ranges.length;
  const list = (name: string) => ranges.map((_, i) => `[${name}${i}]`).join('');
  const lines: string[] = [];
  if (want.picture) {
    lines.push(`[0:v:0]fps=${rate.text}:start_time=0,setsar=1,split=${n}${list('vs')}`);
    ranges.forEach((r, i) => lines.push(`[vs${i}]trim=start_frame=${r.from}:end_frame=${r.to},setpts=PTS-STARTPTS[v${i}]`));
  }
  if (want.sound) {
    // Sound is made stereo here (a phone's mono, a camera's 5.1) and starts at the same instant as the picture.
    lines.push(`[0:a:0]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=${n}${list('as')}`);
    ranges.forEach((r, i) => {
      const seconds = (r.to - r.from) / rate.fps;
      const fades = n > 1 ? `,afade=t=in:d=0.004,afade=t=out:st=${n6(seconds - 0.004)}:d=0.004` : '';
      lines.push(`[as${i}]atrim=start=${n6(r.from / rate.fps)}:end=${n6(r.to / rate.fps)},asetpts=PTS-STARTPTS${fades}[a${i}]`);
    });
  }
  const joined = ranges.map((_, i) => `${want.picture ? `[v${i}]` : ''}${want.sound ? `[a${i}]` : ''}`).join('');
  lines.push(`${joined}concat=n=${n}:v=${want.picture ? 1 : 0}:a=${want.sound ? 1 : 0}${want.picture ? '[vcut]' : ''}${want.sound ? '[acut]' : ''}`);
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

/** True when the finished file has sound: the video's own, or music and effects laid on a silent one. */
const hasSound = (plan: GraphPlan): boolean => plan.hasAudio || !!(plan.sound && (plan.sound.mix.music.length || plan.sound.mix.sfx.length));

/**
 * Sound after the cut, in order: the voice cleaned (when asked), music and sound effects laid over it, then one
 * loudness for the whole mix. `first` is the ffmpeg input number of the first music or effect input; `last` replaces
 * the loudness filters (the export measures the mix with a meter there before it chooses them).
 */
function soundStage(plan: GraphPlan, first: number, last?: string[]): string[] {
  const { sound } = plan;
  // Without the newer plan the sound is levelled in one pass, as before.
  if (!sound) return [`[acut]${(last ?? ['loudnorm=I=-16:TP=-1.5:LRA=11', 'aresample=48000']).join(',')}[aout]`];
  const lines: string[] = [];
  // A video with no sound of its own still gets its music: laid on silence of the video's length.
  if (plan.hasAudio) lines.push(`[acut]${sound.clean ? voiceFilters().join(',') : 'anull'}[avoice]`);
  else lines.push(`anullsrc=r=48000:cl=stereo,aformat=sample_fmts=fltp,atrim=end=${n6(sound.seconds)}[avoice]`);
  lines.push(...mixLines(sound.mix, first, 'avoice', 'amixed'));
  lines.push(`[amixed]${[...(last ?? sound.level), 'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo'].join(',')}[aout]`);
  return lines;
}

/** The whole filter graph for one export, built from the plan alone. Music and effect inputs follow the graphics' inputs. */
export function buildGraph(plan: GraphPlan): Graph {
  const lines = cutStage(plan);
  lines.push(...pictureStage(plan));
  const sound = hasSound(plan);
  if (sound) lines.push(...soundStage(plan, 1 + (plan.graphics?.length ?? 0)));
  return { text: lines.join(';\n'), video: '[vout]', audio: sound ? '[aout]' : null };
}

/**
 * The sound alone, with `last` in place of the loudness filters: for measuring the mix before the real run.
 * The video file is input 0 and the music and effect inputs follow it directly. Null when there is no sound at all.
 */
export function buildSoundGraph(plan: GraphPlan, last: string[]): Graph | null {
  if (!hasSound(plan)) return null;
  const lines = plan.hasAudio ? cutStage(plan, { picture: false, sound: true }) : [];
  lines.push(...soundStage(plan, 1, last));
  return { text: lines.join(';\n'), video: '', audio: '[aout]' };
}
