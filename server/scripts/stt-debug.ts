// tsx scripts/stt-debug.ts <16 kHz mono wav> [out.json]   Runs the local speech engine alone and prints what it heard.
import fs from 'node:fs';
import { local } from '../src/engines/stt/local';
const t = Date.now();
const r = await local.transcribe(process.argv[2]!, () => {});
console.log(((Date.now() - t) / 1000).toFixed(1) + 's', r.words.length, 'words', Math.round(process.memoryUsage().rss / 1e6) + 'MB');
if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(r.words));
else console.log(r.words.map(w => w.text).join(' '));
