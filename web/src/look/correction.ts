import { keptRanges, measureCorrection, type Correction, type Project } from '@bmv/shared';

const W = 64, FRAMES = 5, WAIT_MS = 4000;

function seekTo(video: HTMLVideoElement, t: number): Promise<boolean> {
  return new Promise(resolve => {
    const done = (ok: boolean) => { clearTimeout(timer); video.removeEventListener('seeked', seeked); resolve(ok); };
    const seeked = () => done(true);
    const timer = setTimeout(() => done(false), WAIT_MS);
    video.addEventListener('seeked', seeked);
    video.currentTime = t;
  });
}

const measured = new Map<string, Promise<Correction | null>>();

/**
 * "Correct the footage": looks at a few small frames from across the kept video and measures the correction.
 * It reads them through its own hidden player, so the video on the stage does not move.
 */
export function measureVideo(url: string, project: Project): Promise<Correction | null> {
  let job = measured.get(url);
  if (!job) {
    job = measure(url, project).catch(() => null);
    measured.set(url, job);
    void job.then(c => { if (!c) measured.delete(url); });
  }
  return job;
}

async function measure(url: string, project: Project): Promise<Correction | null> {
  const duration = project.media?.duration ?? 0;
  const kept = keptRanges(project.cuts, duration);
  const total = kept.reduce((sum, r) => sum + r.end - r.start, 0);
  if (!total) return null;
  // Evenly spread moments of the kept video, as source times.
  const times = Array.from({ length: FRAMES }, (_, i) => {
    let left = ((i + 0.5) / FRAMES) * total;
    for (const r of kept) { if (left <= r.end - r.start) return r.start + left; left -= r.end - r.start; }
    return duration / 2;
  });

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The video did not open')), WAIT_MS * 2);
      video.addEventListener('loadeddata', () => { clearTimeout(timer); resolve(); }, { once: true });
      video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('The video did not open')); }, { once: true });
    });
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = Math.max(1, Math.round((W * video.videoHeight) / Math.max(1, video.videoWidth)));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const frames: Uint8ClampedArray[] = [];
    for (const t of times) {
      if (!(await seekTo(video, t))) continue;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
    }
    return frames.length ? measureCorrection(frames) : null;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
