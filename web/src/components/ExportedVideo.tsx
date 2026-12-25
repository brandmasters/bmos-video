import { forwardRef, type CSSProperties } from 'react';
import { SHAPES, shapeRatio, type Shape } from '@bmv/shared';
import { api, isMock } from '../api';

interface Props {
  /** The finished file, relative to the media folder. */
  file: string;
  /** "16:9" | "9:16" | "1:1" */
  shape: string;
  /** Mock mode only: where the picture was framed (0..1 each way). */
  fit?: { x: number; y: number };
  autoPlay?: boolean;
  label: string;
}

/**
 * A finished file, playing in its own shape.
 * Mock mode has one sample file for every shape, so there the picture is cropped on screen to stand in for the real crop.
 */
export const ExportedVideo = forwardRef<HTMLVideoElement, Props>(function ExportedVideo({ file, shape, fit, autoPlay, label }, ref) {
  const known = SHAPES.find(s => s === shape) as Shape | undefined;
  const style: CSSProperties = { aspectRatio: known ? shapeRatio(known) : undefined };
  if (isMock) { style.objectFit = 'cover'; style.objectPosition = `${(fit?.x ?? 0.5) * 100}% ${(fit?.y ?? 0.5) * 100}%`; }
  return <video ref={ref} className="ve-exp-video" data-shape={shape} style={style} src={api.mediaUrl(file)} controls autoPlay={autoPlay} playsInline preload="auto" aria-label={label} />;
});
