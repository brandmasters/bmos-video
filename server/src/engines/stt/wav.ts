import fs from 'node:fs/promises';
import { PlainError } from '../../errors';

/** A 16-bit mono WAV file that is read a stretch at a time, so an hour of sound never sits in memory whole. */
export interface WavFile {
  /** Number of samples in the file. */
  samples: number;
  /** Samples `from` up to `to` (not included), each between -1 and 1. */
  read(from: number, to: number): Promise<Float32Array>;
  close(): Promise<void>;
}

export async function openWav(file: string): Promise<WavFile> {
  const handle = await fs.open(file, 'r');
  try {
    const size = (await handle.stat()).size;
    const head = Buffer.alloc(Math.min(size, 65536));
    await handle.read(head, 0, head.length, 0);
    let at = 12;
    while (at + 8 <= head.length && head.toString('latin1', at, at + 4) !== 'data') at += 8 + head.readUInt32LE(at + 4) + (head.readUInt32LE(at + 4) & 1);
    if (head.toString('latin1', 0, 4) !== 'RIFF' || at + 8 > head.length) throw new PlainError('The sound of this video could not be read.');
    const first = at + 8;
    // The length written in the file is wrong for sound over 4 GB or cut short, so the file's own size decides.
    const samples = Math.max(0, (size - first) >> 1);
    return {
      samples,
      async read(from, to) {
        const a = Math.max(0, Math.min(samples, Math.floor(from))), b = Math.max(a, Math.min(samples, Math.floor(to)));
        const buf = Buffer.alloc((b - a) * 2);
        await handle.read(buf, 0, buf.length, first + a * 2);
        const out = new Float32Array(b - a);
        for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
        return out;
      },
      close: () => handle.close(),
    };
  } catch (err) {
    await handle.close();
    throw err;
  }
}

/** Reads a whole 16-bit mono WAV file. For short files and tests. */
export async function readWav(file: string): Promise<Float32Array> {
  const wav = await openWav(file);
  try { return await wav.read(0, wav.samples); } finally { await wav.close(); }
}
