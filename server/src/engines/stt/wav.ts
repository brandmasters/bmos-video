import fs from 'node:fs/promises';
import { PlainError } from '../../errors';

/** Reads a 16-bit mono WAV file as samples between -1 and 1. */
export async function readWav(file: string): Promise<Float32Array> {
  const buf = await fs.readFile(file);
  let at = 12;
  while (at + 8 <= buf.length && buf.toString('latin1', at, at + 4) !== 'data') at += 8 + buf.readUInt32LE(at + 4);
  if (at + 8 > buf.length) throw new PlainError('The sound of this video could not be read.');
  const samples = new Float32Array((buf.length - at - 8) >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = buf.readInt16LE(at + 8 + i * 2) / 32768;
  return samples;
}
