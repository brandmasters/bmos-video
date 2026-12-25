import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { PlainError } from '../errors';
import { ffmpeg, ffprobe } from './ffmpeg';

const exec = promisify(execFile);

export const SAMPLE_TITLE = 'Sample: writing for everyone';
export const SAMPLE_FILE = 'source.mp4';

/** Read aloud by the Mac's own voice. It has two fillers, a long pause and a sentence started three times. */
export const SAMPLE_SCRIPT = 'So most founders post every week, um, and nobody replies. [[slnc 1600]] '
  + 'The reason is simple. You are writing for, uh, for everyone. '
  + 'The reason is simple. You are writing for everyone, you know, and. '
  + 'The reason is simple. You are writing for everyone, so nobody feels it is for them. '
  + 'Basically, do this for four weeks and watch who starts writing back.';

/** Makes the built-in sample clip in `dir`: a moving test picture (1280x720, 30 fps) with a spoken script. */
export async function makeSample(dir: string): Promise<void> {
  const speech = path.join(dir, 'speech.aiff');
  try {
    await exec('say', ['-o', speech, SAMPLE_SCRIPT]);
  } catch (err) {
    throw new PlainError('The sample clip needs a Mac: it is read aloud by the built-in voice.', 501, { cause: err });
  }
  try {
    const seconds = (await probeSound(speech)) + 0.5;
    await ffmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-i', speech, '-t', seconds.toFixed(3), '-af', 'apad',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
      '-movflags', '+faststart', path.join(dir, SAMPLE_FILE),
    ]);
  } finally {
    await fs.rm(speech, { force: true });
  }
}

async function probeSound(file: string): Promise<number> {
  return Number(await ffprobe(['-show_entries', 'format=duration', '-of', 'csv=p=0', file]));
}
