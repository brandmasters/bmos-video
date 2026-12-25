import fs from 'node:fs/promises';
import path from 'node:path';
import { SHAPES, exportShape, exportSizeAllowed, keptRanges, shapeName, sizeName, type ExportFile, type Job, type Project, type Shape } from '@bmv/shared';
import { config, mediaPath, projectDir } from '../config';
import { PlainError } from '../errors';
import { buildAss } from '../export/ass';
import { captionCues } from '../export/cues';
import { captionFonts } from '../export/fonts';
import { frameOf, frameRanges, rateOf, shapeFrame, type Frame } from '../export/frame';
import { buildGraph, buildSoundGraph, type GraphPlan } from '../export/graph';
import { clearGraphics, renderGraphics, type GraphicLayer } from '../export/graphics';
import { LOOK_FILE, measureProject, writeLook } from '../export/look';
import { METER, balance, prepareSound, readLoudness, type Loudness } from '../export/sound';
import { hdrScaleOptions, sdrFilters } from '../media/colour';
import { ffmpeg } from '../media/ffmpeg';
import { probeSource } from '../media/probe';
import { readLibrary } from '../store/library';
import { readProject, updateProject } from '../store/projects';
import { enqueue, hasJob, type Report } from './queue';

export const EXPORT_NAME = /^export-(\d+)\.mp4$/;

/** Which shape and size to make. Missing values come from the project. */
export interface ExportAsk { aspect?: string; height?: number }

/** What one export will make: the shape its file is kept under, and the picture's frame. */
export interface ExportTarget { shape: Shape; height: number; frame: Frame; cropped: boolean }

const isShape = (s: unknown): s is Shape => SHAPES.includes(s as Shape);

/**
 * The shape, size and frame for an export, by the shared rules (`exportSize`, `exportCrop`, `exportSizeAllowed`).
 * A project set to "as recorded" keeps the recording's own frame, never cropped and never made larger, and its file
 * is kept under the nearest of the three shapes (`exportShape`).
 */
export function exportTarget(p: Project, ask: ExportAsk = {}): ExportTarget {
  const media = p.media;
  if (!media) throw new PlainError('This video has not finished coming in yet.', 409);
  const aspect = ask.aspect ?? p.export.aspect;
  if (aspect !== 'source' && !isShape(aspect)) throw new PlainError('That shape is not one this editor makes. Choose wide, tall or square.');
  const height = Number(ask.height ?? p.export.height) || 1080;
  if (![720, 1080, 2160].includes(height)) throw new PlainError('That size is not one this editor makes. Choose 720p, 1080p or 4K.');
  const shape = isShape(aspect) ? aspect : exportShape(p);
  if (!exportSizeAllowed(media, shape, height)) throw new PlainError(`This recording is too small for ${sizeName(height)} in ${shapeName(shape).toLowerCase()}. Choose 1080p.`);
  if (!isShape(aspect)) return { shape, height, frame: frameOf(media, { ...p.export, aspect: 'source', height }), cropped: false };
  return { shape, height, frame: shapeFrame({ export: p.export, media }, shape, height), cropped: true };
}

/**
 * The encoder. libx264 at this quality is the reference: exact frame control and the same result on any computer.
 * Set EXPORT_ENCODER=videotoolbox in .env to use the Mac's hardware encoder instead: much faster, a larger file
 * for the same picture quality, and only on a Mac. See server/README.md for the measured difference.
 */
function encoder(frame: { width: number; height: number }, fps: number): string[] {
  if (process.env.EXPORT_ENCODER === 'videotoolbox') {
    // About 12 Mbit/s for 1080p at 30 frames a second, scaled with the size and rate of the picture.
    const mbit = Math.min(60, Math.max(2, (frame.width * frame.height * Math.max(24, fps)) / (1920 * 1080 * 30) * 12));
    return ['-c:v', 'h264_videotoolbox', '-profile:v', 'high', '-b:v', `${mbit.toFixed(1)}M`, '-maxrate', `${(mbit * 1.5).toFixed(1)}M`, '-bufsize', `${(mbit * 2).toFixed(1)}M`, '-allow_sw', '1'];
  }
  return ['-c:v', 'libx264', '-preset', process.env.EXPORT_PRESET ?? 'medium', '-crf', '19'];
}

/** What an export made, for whoever asked for it (a job, or a workflow's export step). */
export interface Exported { file: string; shape: Shape; height: number; seconds: number; frame: Frame; leftOut: string[]; loudness: Loudness | null }

/** Renders one shape of the finished video from the document as it is saved right now, and records the file on the project. */
export async function renderExport(id: string, report: Report, ask: ExportAsk = {}): Promise<Exported> {
  let p = await readProject(id);
  const media = p.media;
  if (!media) throw new PlainError('This video has not finished coming in yet.', 409);
  const dir = projectDir(id);
  const rate = rateOf(media.fps);
  const ranges = frameRanges(keptRanges(p.cuts, media.duration), rate.fps);
  if (!ranges.length) throw new PlainError('Everything in this video is cut. Put something back, then export.');
  const { shape, height, frame, cropped } = exportTarget(p, ask);
  const seconds = ranges.reduce((s, r) => s + (r.to - r.from), 0) / rate.fps;
  // A version made for another channel plays the first video's recording: the file sits in that project's folder.
  const source = path.relative(dir, path.join(config.mediaDir, media.file));

  report(0, 'Getting the export ready');
  const { hdr, matrix } = await probeSource(path.join(config.mediaDir, media.file));
  const library = await readLibrary();

  // "Correct the footage" is on, but the browser never measured this video: measure it here, the same way, and keep the numbers.
  if (p.look.correct && !p.look.correction) {
    const correction = await measureProject(p, matrix);
    if (correction) {
      p = { ...p, look: { ...p.look, correction } };
      // `updatedAt` is left alone, so a browser tab that is editing this video can still save.
      await updateProject(id, stored => (stored.look.correct && !stored.look.correction ? { ...stored, look: { ...stored.look, correction } } : stored), { touch: false });
    }
  }

  // ffmpeg runs inside the project folder and is given short names, so no folder name can upset its filter text.
  const work = ['captions.ass', 'export.filter', 'sound.filter', LOOK_FILE];
  const old = (await fs.readdir(dir)).filter(f => EXPORT_NAME.test(f));
  const name = `export-${Math.max(0, ...old.map(f => Number(EXPORT_NAME.exec(f)![1]))) + 1}.mp4`;
  let graphics: GraphicLayer[] = [];
  let leftOut: string[] = [];
  let loudness: Loudness | null = null;
  try {
    let captions = null;
    if (p.captions.on && p.captions.lines.length) {
      await fs.writeFile(path.join(dir, 'captions.ass'), buildAss(captionCues(p), p.captions.style, { ...frame, shape: cropped ? shape : undefined }, await captionFonts()));
      captions = { file: 'captions.ass', fontsDir: path.relative(dir, config.fontsDir).split(path.sep).join('/') };
    }
    const look = await writeLook(p.look, library.looks ?? [], dir);
    const sdr = hdr ? { scale: hdrScaleOptions(hdr), filters: await sdrFilters(hdr, dir) } : undefined;

    const mix = await prepareSound(p, dir, seconds);
    work.push(...mix.work);
    leftOut = mix.leftOut;
    const plan: GraphPlan = { sdr, ranges, rate, hasAudio: media.hasAudio, frame, look, matrix, captions, sound: { clean: p.voice.clean, mix, level: [], seconds } };
    const soundInputs = mix.inputs.flatMap(i => i.args);

    // The whole mix is heard once (twice when its peaks need holding) to find the one gain that brings it to streaming loudness.
    if (buildSoundGraph(plan, [])) {
      report(0.01, 'Balancing the sound');
      const measure = async (last: string[]): Promise<Loudness | null> => {
        await fs.writeFile(path.join(dir, 'sound.filter'), buildSoundGraph(plan, [...last, METER])!.text);
        return readLoudness(await ffmpeg(['-vn', '-i', source, ...soundInputs, '-filter_complex_script', 'sound.filter', '-map', '[aout]', '-f', 'null', '-'], { cwd: dir, logs: true }));
      };
      const found = await balance(measure);
      plan.sound!.level = found.filters;
      loudness = found.before;
    }

    if (p.graphics.length) {
      report(0.04, 'Drawing the graphics');
      // As in the preview: the templates are told the shape when the picture is made in it; "as recorded" draws them plain.
      graphics = await renderGraphics({ graphics: p.graphics, brand: library.brand ?? {}, frame, shape: cropped ? shape : undefined, fps: rate.fps, seconds, dir });
    }
    const graph = buildGraph({ ...plan, graphics });
    await fs.writeFile(path.join(dir, 'export.filter'), graph.text);

    report(0.06, 'Making the finished video');
    await ffmpeg([
      '-i', source,
      ...graphics.flatMap(g => ['-framerate', rate.text, '-start_number', '1', '-i', g.pattern]),
      ...soundInputs,
      '-filter_complex_script', 'export.filter', '-map', graph.video, ...(graph.audio ? ['-map', graph.audio] : []),
      ...encoder(frame, rate.fps), '-r', rate.text,
      ...(graph.audio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'] : []),
      '-t', seconds.toFixed(6), '-movflags', '+faststart', name,
    ], { cwd: dir, seconds, onProgress: f => report(0.06 + f * 0.93) });
  } catch (err) {
    await fs.rm(path.join(dir, name), { force: true });
    // A failure while drawing the graphics already says what went wrong in plain words.
    throw err instanceof PlainError ? err : new PlainError('The finished video could not be made. Try the export again.', 500, { cause: err });
  } finally {
    await Promise.all(work.map(f => fs.rm(path.join(dir, f), { force: true })));
    await clearGraphics(dir);
  }

  // The person may have kept editing while this ran, so only the export's own fields are touched, and `updatedAt` is left alone.
  const file = mediaPath(id, name);
  const made: ExportFile = { file, renderedAt: new Date().toISOString(), height: cropped ? height : Math.min(height, frame.width, frame.height) };
  const summary = `${sizeName(made.height!)} ready${leftOut.length ? ', music left out' : ''}`;
  const saved = await updateProject(id, now => ({
    ...now,
    export: { ...now.export, file, renderedAt: made.renderedAt, files: { ...now.export.files, [shape]: made } },
    steps: now.steps.map(s => (s.key === 'export' ? { ...s, status: leftOut.length ? 'review' : 'done', summary } : s)),
  }), { touch: false });
  // One file per shape: the older file for this shape goes, and so does any file no shape points at.
  const kept = new Set(Object.values(saved.export.files ?? {}).map(f => path.basename(f.file)));
  await Promise.all(old.filter(f => !kept.has(f)).map(f => fs.rm(path.join(dir, f), { force: true })));
  return { file, shape, height: made.height!, seconds, frame, leftOut, loudness };
}

/** Starts the export of one shape. Refuses (400) a shape or size the shared rules refuse. */
export function startExport(project: Project, ask: ExportAsk = {}): Job {
  const { shape } = exportTarget(project, ask);
  if (hasJob(project.id, 'workflow')) throw new PlainError('This video is still editing itself. Export it when that is done.', 409);
  return enqueue(project.id, 'export', 'Waiting its turn', async report => { await renderExport(project.id, report, ask); }, undefined, { aspect: shape });
}

