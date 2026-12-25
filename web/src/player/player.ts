import { useSyncExternalStore } from 'react';
import { keptRanges, removedRanges, skipTarget, type Cut, type Range } from '@bmv/shared';

/** A cut this close ahead of the playhead is jumped now, so the seek is hidden (docs/ARCHITECTURE.md, Preview). */
const JUMP_EARLY = 0.08;
const NEAR_END = 0.04;

/**
 * Plays the light copy and skips what was cut.
 * `t` is SOURCE time. While paused, `t` is ours and the video follows; while playing, the video leads.
 */
class Player {
  t = 0;
  playing = false;
  private video: HTMLVideoElement | null = null;
  private removed: Range[] = [];
  private kept: Range[] = [];
  private duration = 0;
  private raf = 0;
  private listeners = new Set<() => void>();

  attach(video: HTMLVideoElement): () => void {
    this.video = video;
    video.currentTime = this.t;
    const ended = () => this.finish();
    video.addEventListener('ended', ended);
    this.emit();
    const frame = () => { this.raf = requestAnimationFrame(frame); this.tick(); };
    this.raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(this.raf);
      video.removeEventListener('ended', ended);
      video.pause();
      this.playing = false;
      this.video = null;
    };
  }

  /** The video element on the stage, when there is one. The look and the look thumbnails read their frames from it. */
  get element(): HTMLVideoElement | null { return this.video; }

  /** New project or new cuts. The playhead stays where it is. */
  setCuts(cuts: Cut[], duration: number): void {
    this.duration = duration;
    this.removed = removedRanges(cuts, duration);
    this.kept = keptRanges(cuts, duration);
  }

  reset(): void {
    this.t = 0;
    this.playing = false;
    this.emit();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private emit(): void { this.listeners.forEach(l => l()); }

  private get end(): number { return this.kept[this.kept.length - 1]?.end ?? this.duration; }
  private get start(): number { return this.kept[0]?.start ?? 0; }

  private tick(): void {
    const v = this.video;
    if (!v || !this.playing) return;
    let t = v.currentTime;
    if (t >= this.end - NEAR_END) { this.finish(); return; }
    const target = skipTarget(t + JUMP_EARLY, this.removed);
    if (target !== null) {
      if (target >= this.end - NEAR_END) { this.finish(); return; }
      // One seek clears the whole removed stretch: back-to-back cuts are already merged into one range.
      t = target + 0.001;
      v.currentTime = t;
    }
    if (t !== this.t) { this.t = t; this.emit(); }
  }

  private finish(): void {
    this.video?.pause();
    this.playing = false;
    this.moveTo(this.end);
  }

  private moveTo(t: number): void {
    this.t = Math.min(this.duration, Math.max(0, t));
    if (this.video) this.video.currentTime = this.t;
    this.emit();
  }

  play(): void {
    const v = this.video;
    if (!v || this.playing || !this.kept.length) return;
    if (this.t >= this.end - NEAR_END * 2) this.moveTo(this.start);
    const target = skipTarget(this.t, this.removed);
    if (target !== null) this.moveTo(target + 0.001);
    this.playing = true;
    this.emit();
    v.play().catch(() => {
      // The browser refused or the video was taken away; fall back to paused.
      if (this.playing) { this.playing = false; this.emit(); }
    });
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    const v = this.video;
    if (v) { v.pause(); this.t = v.currentTime; }
    this.emit();
  }

  toggle(): void { if (this.playing) this.pause(); else this.play(); }

  /** Jump to a source time. Landing inside a cut is allowed while paused; Play then skips out of it. */
  seek(t: number): void { this.moveTo(t); }

  stepBy(seconds: number): void { this.seek(this.t + seconds); }
}

export const player = new Player();

/** Re-renders only when the picked value changes, so a component can follow the playhead cheaply. */
export function useTime<T extends string | number | boolean | null>(pick: (t: number) => T): T {
  return useSyncExternalStore(player.subscribe, () => pick(player.t));
}

export function usePlaying(): boolean {
  return useSyncExternalStore(player.subscribe, () => player.playing);
}
