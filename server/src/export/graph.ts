import type { Frame, FrameRange } from './frame';

export interface GraphPlan {
  ranges: FrameRange[];
  /** Frame rate as ffmpeg text, e.g. "30" or "30000/1001", and as a number. */
  rate: { fps: number; text: string };
  hasAudio: boolean;
  frame: Frame;
  /** From `lookToFfmpeg`. */
  look: string[];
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

/** Picture stages after the cut, in order. Each is a list of filters, possibly empty. */
function pictureStages(plan: GraphPlan): string[][] {
  const { frame } = plan;
  return [
    [...(frame.crop ? [`crop=${frame.crop.width}:${frame.crop.height}`] : []), `scale=${frame.width}:${frame.height}:flags=lanczos${plan.sdr?.scale ?? ''}`, ...(plan.sdr?.filters ?? [])],
    plan.look,
    // Stage 2: graphics go here (intro card, name title, logo: `overlay` of pictures made from the same templates as the preview).
    plan.captions ? [`subtitles=${plan.captions.file}:fontsdir=${plan.captions.fontsDir}`] : [],
    ['format=yuv420p'],
  ];
}

/** Sound stages after the cut, in order. */
function soundStages(): string[][] {
  return [
    // Stage 2: voice clean-up goes here, then music and sound effects are mixed in (`sidechaincompress` lowers music under speech).
    ['loudnorm=I=-16:TP=-1.5:LRA=11', 'aresample=48000'],
  ];
}

/** The whole filter graph for one export, built from the plan alone. */
export function buildGraph(plan: GraphPlan): Graph {
  const lines = cutStage(plan);
  lines.push(`[vcut]${pictureStages(plan).flat().join(',')}[vout]`);
  if (plan.hasAudio) lines.push(`[acut]${soundStages().flat().join(',')}[aout]`);
  return { text: lines.join(';\n'), video: '[vout]', audio: plan.hasAudio ? '[aout]' : null };
}
