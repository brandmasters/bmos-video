import fs from 'node:fs/promises';
import path from 'node:path';
import { clock, exportShape, keptRanges, type Job, type Project } from '@bmv/shared';
import { config, mediaPath, projectDir } from '../config';
import { PlainError } from '../errors';
import { buildAss } from '../export/ass';
import { captionCues } from '../export/cues';
import { captionFonts } from '../export/fonts';
import { frameOf, frameRanges, rateOf } from '../export/frame';
import { buildGraph } from '../export/graph';
import { clearGraphics, renderGraphics, type GraphicLayer } from '../export/graphics';
import { LOOK_FILE, measureProject, writeLook } from '../export/look';
import { hdrScaleOptions, sdrFilters } from '../media/colour';
import { ffmpeg } from '../media/ffmpeg';
import { probeSource } from '../media/probe';
import { readLibrary } from '../store/library';
import { readProject, writeProject } from '../store/projects';
import { enqueue, type Report } from './queue';

const EXPORT_NAME = /^export-(\d+)\.mp4$/;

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

async function run(id: string, report: Report): Promise<void> {
  let p = await readProject(id);
  const media = p.media;
  if (!media) throw new PlainError('This video has not finished coming in yet.', 409);
  const dir = projectDir(id);
  const rate = rateOf(media.fps);
  const ranges = frameRanges(keptRanges(p.cuts, media.duration), rate.fps);
  if (!ranges.length) throw new PlainError('Everything in this video is cut. Put something back, then export.');
  const frame = frameOf(media, p.export);
  const seconds = ranges.reduce((s, r) => s + (r.to - r.from), 0) / rate.fps;

  report(0, 'Getting the export ready');
  const { hdr, matrix } = await probeSource(path.join(config.mediaDir, media.file));
  const library = await readLibrary();

  // "Correct the footage" is on, but the browser never measured this video: measure it here, the same way, and keep the numbers.
  if (p.look.correct && !p.look.correction) {
    const correction = await measureProject(p, matrix);
    if (correction) {
      p = { ...p, look: { ...p.look, correction } };
      const stored = await readProject(id);
      // `updatedAt` is left alone, so a browser tab that is editing this video can still save.
      if (stored.look.correct && !stored.look.correction) await writeProject({ ...stored, look: { ...stored.look, correction } });
    }
  }

  // ffmpeg runs inside the project folder and is given short names, so no folder name can upset its filter text.
  const work = ['captions.ass', 'export.filter', LOOK_FILE];
  let captions = null;
  if (p.captions.on && p.captions.lines.length) {
    await fs.writeFile(path.join(dir, 'captions.ass'), buildAss(captionCues(p), p.captions.style, frame, await captionFonts()));
    captions = { file: 'captions.ass', fontsDir: path.relative(dir, config.fontsDir).split(path.sep).join('/') };
  }
  const look = await writeLook(p.look, library.looks ?? [], dir);
  const sdr = hdr ? { scale: hdrScaleOptions(hdr), filters: await sdrFilters(hdr, dir) } : undefined;

  const old = (await fs.readdir(dir)).filter(f => EXPORT_NAME.test(f));
  const name = `export-${Math.max(0, ...old.map(f => Number(EXPORT_NAME.exec(f)![1]))) + 1}.mp4`;
  let graphics: GraphicLayer[] = [];
  try {
    if (p.graphics.length) {
      report(0.01, 'Drawing the graphics');
      // As in the preview: the templates are told the shape only when the picture is cropped to it.
      graphics = await renderGraphics({ graphics: p.graphics, brand: library.brand ?? {}, frame, shape: frame.crop ? exportShape(p) : undefined, fps: rate.fps, seconds, dir });
    }
    const graph = buildGraph({ sdr, ranges, rate, hasAudio: media.hasAudio, frame, look, matrix, graphics, captions });
    await fs.writeFile(path.join(dir, 'export.filter'), graph.text);

    report(0.03, 'Making the finished video');
    await ffmpeg([
      '-i', path.basename(media.file),
      ...graphics.flatMap(g => ['-framerate', rate.text, '-start_number', '1', '-i', g.pattern]),
      '-filter_complex_script', 'export.filter', '-map', graph.video, ...(graph.audio ? ['-map', graph.audio] : []),
      ...encoder(frame, rate.fps), '-r', rate.text,
      ...(graph.audio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'] : []),
      '-movflags', '+faststart', name,
    ], { cwd: dir, seconds, onProgress: f => report(0.03 + f * 0.96) });
  } catch (err) {
    await fs.rm(path.join(dir, name), { force: true });
    // A failure while drawing the graphics already says what went wrong in plain words.
    throw err instanceof PlainError ? err : new PlainError('The finished video could not be made. Try the export again.', 500, { cause: err });
  } finally {
    await Promise.all(work.map(f => fs.rm(path.join(dir, f), { force: true })));
    await clearGraphics(dir);
  }
  // Only the last export is kept.
  await Promise.all(old.map(f => fs.rm(path.join(dir, f), { force: true })));

  // The person may have kept editing while this ran, so only the export's own fields are touched, and `updatedAt` is left alone.
  const now = await readProject(id);
  await writeProject({
    ...now,
    export: { ...now.export, file: mediaPath(id, name), renderedAt: new Date().toISOString() },
    steps: now.steps.map(s => (s.key === 'export' ? { ...s, status: 'done', summary: `${frame.height < frame.width ? frame.height : frame.width}p, ${clock(seconds)}` } : s)),
  });
}

/** Renders the finished video from the document as it is saved right now. */
export function startExport(project: Project): Job {
  if (!project.media) throw new PlainError('This video has not finished coming in yet.', 409);
  return enqueue(project.id, 'export', 'Waiting its turn', report => run(project.id, report));
}
