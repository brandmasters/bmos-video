/**
 * One real video dropped with a workflow, on a server of its own: uploads it, waits while it edits itself, and prints
 * each step's outcome, the times, and checks on the finished file (length against the cut, loudness, true peak).
 *
 *   PORT=4896 MEDIA_DIR=media/agent-work MODELS_DIR=media/models npx tsx src/main.ts
 *   HPORT=4896 HMEDIA=<repo>/media/agent-work npx tsx scripts/workflow-run.ts <file> [workflowId]
 */
import fs from 'node:fs';
import path from 'node:path';
import { projectDurations, type Job, type Project } from '@bmv/shared';
import { METER, readLoudness } from '../src/export/sound';
import { ffmpeg, ffprobe } from '../src/media/ffmpeg';

const BASE = `http://127.0.0.1:${process.env.HPORT ?? 4896}`;
const MEDIA = process.env.HMEDIA!;
const [source, workflowId = 'wf-linkedin'] = process.argv.slice(2) as [string, string?];
const json = async <T>(url: string, init?: RequestInit): Promise<T> => await (await fetch(BASE + url, init)).json() as T;

const form = new FormData();
form.append('workflowId', workflowId);
form.append('file', await fs.openAsBlob(source), path.basename(source));
const t0 = Date.now();
const made = await json<{ project: Project; job: Job }>('/api/projects', { method: 'POST', body: form });
const id = made.project.id;
let imported = 0, p: Project;
const stepAt: Record<string, number> = {};
for (;;) {
  p = await json<Project>(`/api/projects/${id}`);
  if (!imported && p.status !== 'importing') imported = Date.now();
  for (const s of p.steps) if (s.status !== 'waiting' && s.status !== 'working' && s.status !== 'off' && !(s.key in stepAt) && p.status !== 'importing') stepAt[s.key] = (Date.now() - imported) / 1000;
  if (p.status !== 'importing' && p.status !== 'editing-itself') break;
  await new Promise(r => setTimeout(r, 200));
}
const done = Date.now();
const out: Record<string, unknown> = {
  file: path.basename(source), id, status: p.status, importS: (imported - t0) / 1000, workflowS: (done - imported) / 1000,
  media: p.media && { w: p.media.width, h: p.media.height, fps: p.media.fps, duration: p.media.duration },
  words: p.transcript?.words.length, steps: p.steps.map(s => `${s.key}: ${s.status} "${s.summary}"`), stepDoneAtS: stepAt,
  cuts: p.cuts.length, cutBy: [...new Set(p.cuts.map(c => c.by))], audio: p.audio.map(a => a.sfx ?? a.name),
};
const file = p.export.file;
if (file) {
  const full = path.join(MEDIA, file);
  const raw = JSON.parse(await ffprobe(['-print_format', 'json', '-show_streams', full])) as { streams: { codec_type: string; width?: number; height?: number; duration: string }[] };
  const v = raw.streams.find(s => s.codec_type === 'video')!, a = raw.streams.find(s => s.codec_type === 'audio');
  const want = projectDurations(p).out;
  out.finished = { size: `${v.width}x${v.height}`, seconds: Number(v.duration), cutSays: want, off: Number(v.duration) - want, pictureMinusSound: a ? Number(v.duration) - Number(a.duration) : null, mb: fs.statSync(full).size / 1e6 };
  out.loudness = readLoudness(await ffmpeg(['-i', full, '-vn', '-af', METER, '-f', 'null', '-'], { logs: true }));
}
console.log(JSON.stringify(out, null, 1));
