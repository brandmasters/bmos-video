/**
 * One real video through the whole server: the real upload, the import, a few edits with the shared rules
 * (fillers out, long pauses shortened, three words cut; two stretches cut when there is no speech), captions on, export.
 * Prints times, what was found, and checks on the finished file; saves three frames of the light copy and of the export
 * as PNG in MEDIA/frames to look at.
 *
 *   PORT=4895 MEDIA_DIR=media/hardening MODELS_DIR=media/models npx tsx src/main.ts        (a server of its own)
 *   HPORT=4895 HMEDIA=<repo>/media/hardening FF=<ffmpeg> FP=<ffprobe> SPID=<server pid> npx tsx scripts/real-footage.ts <file>
 *
 * The clips used on 2026-12-25 and where they came from: media/hardening/SOURCES.md (never in git).
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { removeFillers, cutWords, shortenSilences, projectDurations, type Project, type Job } from '@bmv/shared';

const BASE = `http://127.0.0.1:${process.env.HPORT ?? 4895}`;
const MEDIA = process.env.HMEDIA!;
const FF = process.env.FF!, FP = process.env.FP!;
const PID = process.env.SPID;
const file = process.argv[2]!;
const out: Record<string, unknown> = { file: path.basename(file) };

const rss = () => PID ? Number(execFileSync('ps', ['-o', 'rss=', '-p', PID]).toString().trim()) / 1024 : 0;
let peak = 0;
// curl, not fetch: Node's fetch was seen to hang for up to 30 s while the server was busy with speech.
const j = async <T>(method: string, p: string, body?: unknown): Promise<T> => {
  const args = ['-sS', '-m', '120', '-X', method, BASE + p];
  if (body) { fs.writeFileSync(path.join(MEDIA, 'body.tmp.json'), JSON.stringify(body)); args.push('-H', 'content-type: application/json', '--data-binary', `@${path.join(MEDIA, 'body.tmp.json')}`); }
  const d = JSON.parse(execFileSync('curl', args, { maxBuffer: 1 << 28 }).toString());
  if (d && d.error && !d.id) throw new Error(`${method} ${p} ${JSON.stringify(d)}`);
  return d as T;
};
async function wait(id: string): Promise<{ job: Job; stages: Record<string, number> }> {
  const stages: Record<string, number> = {}; let last = '', at = Date.now();
  for (;;) {
    const job = await j<Job>('GET', `/api/jobs/${id}`);
    peak = Math.max(peak, rss());
    const label = job.label.replace(/ \(.*/, '');
    if (label !== last) { if (last) stages[last] = (stages[last] ?? 0) + (Date.now() - at) / 1000; last = label; at = Date.now(); }
    if (job.state === 'done' || job.state === 'failed') { stages[last] = (stages[last] ?? 0) + (Date.now() - at) / 1000; return { job, stages }; }
    await new Promise(r => setTimeout(r, 300));
  }
}
const probe = (f: string) => JSON.parse(execFileSync(FP, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', f]).toString());
function frames(f: string, tag: string, dur: number) {
  const dir = path.join(MEDIA, 'frames'); fs.mkdirSync(dir, { recursive: true });
  for (const [i, frac] of [0.1, 0.5, 0.9].entries())
    execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(dur * frac), '-i', f, '-frames:v', '1', '-vf', 'scale=-2:360', path.join(dir, `${tag}-${i}.png`)]);
}

const t0 = Date.now();
const up = await new Promise<{ project: Project; job: Job }>((res, rej) => {
  const c = spawn('curl', ['-sS', '-F', `file=@${file}`, `${BASE}/api/projects`]); let s = '';
  c.stdout.on('data', d => s += d); c.stderr.on('data', d => process.stderr.write(d));
  c.on('close', code => code === 0 ? res(JSON.parse(s)) : rej(new Error('curl ' + code)));
});
out.uploadS = (Date.now() - t0) / 1000;
const id = up.project.id; out.id = id;
const imp = await wait(up.job.id);
out.import = imp.job.state; out.importError = imp.job.error; out.importS = (Date.now() - t0) / 1000; out.stages = imp.stages;
let p = await j<Project>('GET', `/api/projects/${id}`);
const m = p.media;
if (m) {
  out.media = { w: m.width, h: m.height, fps: m.fps, dur: m.duration, audio: m.hasAudio };
  const pr = probe(path.join(MEDIA, m.proxy));
  out.proxy = pr.streams.map((s: any) => `${s.codec_name} ${s.width ?? ''}x${s.height ?? ''} ${s.pix_fmt ?? ''} ${s.channels ?? ''}ch ${s.duration}`).join(' | ');
  out.proxyMB = fs.statSync(path.join(MEDIA, m.proxy)).size / 1e6;
  out.thumbsKB = fs.statSync(path.join(MEDIA, m.thumbs)).size / 1e3;
  frames(path.join(MEDIA, m.proxy), `${id}-proxy`, m.duration);
  const words = p.transcript?.words ?? [];
  out.words = words.length; out.fillers = words.filter(w => w.kind === 'filler').length;
  out.silences = p.transcript?.silences.length; out.takeGroups = p.takeGroups.length; out.cutStep = p.steps.find(s => s.key === 'cut');
  // edits: fillers out, long pauses shortened, three words from the middle cut, a trim at 40%.
  p = removeFillers(p).project; p = shortenSilences(p).project;
  const mid = words.filter(w => w.kind === 'word'); if (mid.length > 20) p = cutWords(p, mid.slice(10, 13).map(w => w.id));
  if (!words.length) { const { cutRange } = await import('@bmv/shared'); p = cutRange(p, m.duration * 0.3, m.duration * 0.45); p = cutRange(p, m.duration * 0.7, m.duration * 0.8); }
  p = { ...p, captions: { ...p.captions, on: true }, updatedAt: new Date().toISOString() };
  p = await j<Project>('PUT', `/api/projects/${id}`, p);
  out.cuts = p.cuts.length; const want = projectDurations(p).out; out.outputDuration = want;
  const t1 = Date.now();
  const ex = await wait((await j<{ job: Job }>('POST', `/api/projects/${id}/export`)).job.id);
  out.export = ex.job.state; out.exportError = ex.job.error; out.exportS = (Date.now() - t1) / 1000;
  p = await j<Project>('GET', `/api/projects/${id}`);
  if (p.export.file) {
    const ef = path.join(MEDIA, p.export.file); const e = probe(ef);
    const v = e.streams.find((s: any) => s.codec_type === 'video'), a = e.streams.find((s: any) => s.codec_type === 'audio');
    out.exp = `${v.codec_name} ${v.width}x${v.height} ${v.pix_fmt} ${v.r_frame_rate} ${v.color_transfer ?? ''}| ${a ? `${a.codec_name} ${a.channels}ch ${a.sample_rate}` : 'no audio'}`;
    out.expDur = Number(e.format.duration); out.durErr = Number(e.format.duration) - want;
    out.avDiff = a ? Number(v.duration) - Number(a.duration) : null;
    out.expMB = fs.statSync(ef).size / 1e6;
    out.browserOk = v.codec_name === 'h264' && v.pix_fmt === 'yuv420p' && (!a || (a.codec_name === 'aac' && a.channels <= 2));
    frames(ef, `${id}-export`, Number(e.format.duration));
  }
}
out.peakRssMB = Math.round(peak);
fs.writeFileSync(path.join(MEDIA, `result-${id}.json`), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
