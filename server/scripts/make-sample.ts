/**
 * Writes the built-in spoken sample clip (the one "Try the sample video" uses) into a folder, as `source.mp4`.
 * The live checks drop that file on Home like any other video:  npx tsx scripts/make-sample.ts <folder>
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { SAMPLE_FILE, makeSample } from '../src/media/sample';

const dir = path.resolve(process.argv[2] ?? '.');
await fs.mkdir(dir, { recursive: true });
await makeSample(dir);
console.log(path.join(dir, SAMPLE_FILE));
