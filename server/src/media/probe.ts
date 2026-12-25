import fs from 'node:fs';
import { PlainError } from '../errors';
import { ffprobe } from './ffmpeg';

export interface Probe {
  duration: number;
  /** As shown on screen: a phone video filmed upright is tall here. */
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  bytes: number;
}

/** Bright-range (HDR) pictures, as phones film them. `hlg` is what an iPhone makes; `pq` is HDR10. */
export type Hdr = 'hlg' | 'pq';

/** What the server needs to know about a file beyond what goes in the document. */
export interface Source { info: Probe; hdr: Hdr | null }

interface RawStream {
  codec_type?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  color_transfer?: string;
  tags?: { rotate?: string };
  side_data_list?: { rotation?: number }[];
  disposition?: { attached_pic?: number };
}

function rate(text: string | undefined): number {
  const [n, d] = (text ?? '').split('/').map(Number);
  return n && d ? n / d : 0;
}

const COMMON = [24, 25, 30, 50, 60];

/**
 * The frame rate to work at. Phones and screen recorders often film at an uneven rate; the average of such a file
 * is an odd number like 27.31. The file then says what rate it was aiming for, and that is used, so no frame is dropped.
 */
export function workingRate(average: number, aimed: number): number {
  const fps = average || aimed || 30;
  const uneven = average > 0 && aimed > 0 && Math.abs(aimed - average) / aimed > 0.01;
  if (!uneven) return fps;
  if (aimed <= 60.5 && aimed > average) return aimed;
  return COMMON.find(r => r >= average - 0.5) ?? 60;
}

/** Reads what a video file is. Throws plain words when it is not a video. */
export async function probe(file: string): Promise<Probe> {
  return (await probeSource(file)).info;
}

export async function probeSource(file: string): Promise<Source> {
  let raw: { streams?: RawStream[]; format?: { duration?: string } };
  try {
    raw = JSON.parse(await ffprobe(['-print_format', 'json', '-show_format', '-show_streams', file]));
  } catch {
    throw new PlainError('This file could not be read as a video. Try an MP4 or MOV file.');
  }
  const streams = raw.streams ?? [];
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video?.width || !video.height) throw new PlainError('This file has sound but no picture. Add a video file.');
  const duration = Number(raw.format?.duration ?? video.duration ?? 0);
  if (!(duration > 0)) throw new PlainError('This video has no length. The file may be damaged.');
  const turn = Math.abs(Number(video.tags?.rotate ?? video.side_data_list?.find(d => d.rotation !== undefined)?.rotation ?? 0));
  const sideways = turn % 180 === 90;
  const fps = workingRate(rate(video.avg_frame_rate), rate(video.r_frame_rate));
  const info: Probe = {
    duration,
    width: sideways ? video.height : video.width,
    height: sideways ? video.width : video.height,
    fps: Math.round(Math.min(120, Math.max(1, fps)) * 1000) / 1000,
    hasAudio: streams.some(s => s.codec_type === 'audio'),
    bytes: fs.statSync(file).size,
  };
  const hdr = video.color_transfer === 'arib-std-b67' ? 'hlg' : video.color_transfer === 'smpte2084' ? 'pq' : null;
  return { info, hdr };
}
