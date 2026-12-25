// tsx scripts/cut-check.ts <16 kHz mono wav> <project.json>   How loud the sound is at each cut of a saved project.
import fs from 'node:fs';
import { levelAt, quietLevel } from '../src/analysis/snap';
import { envelopeOf } from '../src/media/envelope';

const env = await envelopeOf(process.argv[2]!);
const p = JSON.parse(fs.readFileSync(process.argv[3]!, 'utf8')) as { cuts: { start: number; end: number; reason: string }[] };
const quiet = quietLevel(env), speech = Float32Array.from(env.levels).sort()[Math.floor(env.levels.length * 0.9)]!;
for (const reason of ['filler', 'manual', 'silence']) {
  const edges = p.cuts.filter(c => c.reason === reason).flatMap(c => [c.start, c.end]).map(t => levelAt(env, t));
  if (!edges.length) continue;
  console.log(`${reason}: ${edges.length} cut edges, ${edges.filter(l => l <= quiet).length} in a quiet moment, ${edges.filter(l => l > speech * 0.5).length} in loud speech; levels (of speech level): ${edges.map(l => (l / speech).toFixed(2)).join(' ')}`.slice(0, 700));
}
