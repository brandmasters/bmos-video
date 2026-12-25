import { spawn } from 'node:child_process';
import fs from 'node:fs';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import ffprobeInstaller from '@ffprobe-installer/ffprobe';

/** npm may skip the packages' own "make it runnable" step, so do it here. */
function runnable(file: string): string {
  try { fs.accessSync(file, fs.constants.X_OK); } catch { fs.chmodSync(file, 0o755); }
  return file;
}

export const FFMPEG = runnable(ffmpegInstaller.path);
export const FFPROBE = runnable(ffprobeInstaller.path);
export const FFMPEG_VERSION: string = ffmpegInstaller.version;

export interface RunOptions {
  cwd?: string;
  /** Called with 0..1 as ffmpeg works. Needs `seconds`: how long the result will be. */
  onProgress?: (fraction: number) => void;
  seconds?: number;
  /** Called with raw output instead of collecting it (for piping decoded sound). */
  onData?: (chunk: Buffer) => void;
  /** Resolve with what ffmpeg wrote about its work (its log, at "info" level) instead of its output. For filters that report by logging. */
  logs?: boolean;
}

function run(bin: string, args: string[], opts: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (chunk: Buffer) => {
      if (opts.onData) { opts.onData(chunk); return; }
      const text = chunk.toString();
      out += text;
      const at = /out_time_(?:us|ms)=(\d+)/g;
      let m: RegExpExecArray | null, last: string | undefined;
      while ((m = at.exec(text))) last = m[1];
      if (last && opts.onProgress && opts.seconds) opts.onProgress(Math.min(1, Number(last) / 1e6 / opts.seconds));
    });
    child.stderr.on('data', (chunk: Buffer) => { err = (err + chunk.toString()).slice(opts.logs ? -40000 : -4000); });
    child.on('error', reject);
    child.on('close', code => (code === 0 ? resolve(opts.logs ? err : out) : reject(new Error(`${bin} stopped with code ${code}: ${err.trim()}`))));
  });
}

/** Runs ffmpeg quietly. With `onProgress`, progress is read from ffmpeg's own `-progress` output. */
export function ffmpeg(args: string[], opts: RunOptions = {}): Promise<string> {
  const progress = opts.onProgress ? ['-progress', 'pipe:1', '-nostats'] : [];
  return run(FFMPEG, ['-hide_banner', '-loglevel', opts.logs ? 'info' : 'error', '-nostdin', '-y', ...progress, ...(opts.logs && !opts.onProgress ? ['-nostats'] : []), ...args], opts);
}

export const ffprobe = (args: string[]): Promise<string> => run(FFPROBE, ['-v', 'error', ...args]);
