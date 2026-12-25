// tsx scripts/snap-check.ts <16 kHz mono wav> <words.json>   How many word edges sit in a quiet moment, before and after snapping.
import fs from 'node:fs';
import { levelAt, quietLevel, snapWords } from '../src/analysis/snap';
import { envelopeOf } from '../src/media/envelope';

const env = await envelopeOf(process.argv[2]!);
const words = JSON.parse(fs.readFileSync(process.argv[3]!, 'utf8')) as { text: string; start: number; end: number }[];
const quiet = quietLevel(env);
const speech = Float32Array.from(env.levels).sort()[Math.floor(env.levels.length * 0.9)]!;
function report(name: string, list: typeof words): void {
  const edges = list.flatMap(w => [w.start, w.end]);
  const levels = edges.map(t => levelAt(env, t));
  const inGap = levels.filter(l => l <= quiet).length / levels.length;
  const loud = levels.filter(l => l > speech * 0.5).length / levels.length;
  const sorted = [...levels].sort((a, b) => a - b);
  console.log(`${name}: ${edges.length} edges, ${(inGap * 100).toFixed(0)}% in a quiet moment, ${(loud * 100).toFixed(0)}% in loud speech, median level ${(sorted[sorted.length >> 1]! / speech).toFixed(2)} of speech level`);
}
console.log(`quiet level ${quiet.toFixed(4)}, speech level ${speech.toFixed(4)}`);
report('engine times ', words);
const snapped = snapWords(words, env);
report('after snapping', snapped);
const moved = snapped.flatMap((w, i) => [Math.abs(w.start - words[i]!.start), Math.abs(w.end - words[i]!.end)]);
console.log(`moved: mean ${(moved.reduce((a, b) => a + b, 0) / moved.length * 1000).toFixed(0)} ms, max ${(Math.max(...moved) * 1000).toFixed(0)} ms`);
