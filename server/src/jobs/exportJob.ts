import fs from 'node:fs/promises';
import path from 'node:path';
import { clock, keptRanges, type Job, type Project } from '@bmv/shared';
import { config, mediaPath, projectDir } from '../config';
import { PlainError } from '../errors';
import { buildAss } from '../export/ass';
import { captionCues } from '../export/cues';
import { captionFonts } from '../export/fonts';
import { frameOf, frameRanges, rateOf } from '../export/frame';
import { buildGraph } from '../export/graph';
import { lookToFfmpeg } from '../export/look';
import { hdrScaleOptions, sdrFilters } from '../media/colour';
import { ffmpeg } from '../media/ffmpeg';
import { probeSource } from '../media/probe';
import { readLibrary } from '../store/library';
import { readProject, writeProject } from '../store/projects';
import { enqueue, type Report } from './queue';

const EXPORT_NAME = /^export-(\d+)\.mp4$/;

async function run(id: string, report: Report): Promise<void> {
  const p = await readProject(id);
  const media = p.media;
  if (!media) throw new PlainError('This video has not finished coming in yet.', 409);
  const dir = projectDir(id);
  const rate = rateOf(media.fps);
  const ranges = frameRanges(keptRanges(p.cuts, media.duration), rate.fps);
  if (!ranges.length) throw new PlainError('Everything in this video is cut. Put something back, then export.');
  const frame = frameOf(media, p.export);
  const seconds = ranges.reduce((s, r) => s + (r.to - r.from), 0) / rate.fps;

  report(0, 'Getting the export ready');
  // ffmpeg runs inside the project folder and is given short names, so no folder name can upset its filter text.
  let captions = null;
  if (p.captions.on && p.captions.lines.length) {
    await fs.writeFile(path.join(dir, 'captions.ass'), buildAss(captionCues(p), p.captions.style, frame, await captionFonts()));
    captions = { file: 'captions.ass', fontsDir: path.relative(dir, config.fontsDir).split(path.sep).join('/') };
  }
  const { hdr } = await probeSource(path.join(config.mediaDir, media.file));
  const sdr = hdr ? { scale: hdrScaleOptions(hdr), filters: await sdrFilters(hdr, dir) } : undefined;
  const graph = buildGraph({ sdr, ranges, rate, hasAudio: media.hasAudio, frame, look: lookToFfmpeg(p.look, (await readLibrary()).looks), captions });
  await fs.writeFile(path.join(dir, 'export.filter'), graph.text);

  const old = (await fs.readdir(dir)).filter(f => EXPORT_NAME.test(f));
  const name = `export-${Math.max(0, ...old.map(f => Number(EXPORT_NAME.exec(f)![1]))) + 1}.mp4`;
  try {
    report(0.02, 'Making the finished video');
    await ffmpeg([
      '-i', path.basename(media.file), '-filter_complex_script', 'export.filter', '-map', graph.video, ...(graph.audio ? ['-map', graph.audio] : []),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-r', rate.text,
      ...(graph.audio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'] : []),
      '-movflags', '+faststart', name,
    ], { cwd: dir, seconds, onProgress: f => report(0.02 + f * 0.97) });
  } catch (err) {
    await fs.rm(path.join(dir, name), { force: true });
    throw new PlainError('The finished video could not be made. Try the export again.', 500, { cause: err });
  } finally {
    await Promise.all(['captions.ass', 'export.filter'].map(f => fs.rm(path.join(dir, f), { force: true })));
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
