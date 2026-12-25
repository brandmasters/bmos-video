import type { CSSProperties } from 'react';
import type { Media } from '@bmv/shared';
import { api } from '../api';

/**
 * One tile of the video's thumbnail sprite, for small pictures of the video. `at` is source seconds.
 * Put it on a child of a `.ve-shot--pic` box: the tile keeps its own shape and covers the box, whatever shape the box is.
 */
export function thumbStyle(media: Media | null, at = 3): CSSProperties {
  if (!media?.thumbs) return {};
  const count = Math.max(1, Math.ceil(media.duration / media.thumbEvery));
  const n = Math.min(count - 1, Math.max(0, Math.floor(at / media.thumbEvery)));
  const cols = Math.min(media.thumbCols, count), rows = Math.ceil(count / media.thumbCols);
  const x = cols > 1 ? ((n % media.thumbCols) / (cols - 1)) * 100 : 0, y = rows > 1 ? (Math.floor(n / media.thumbCols) / (rows - 1)) * 100 : 0;
  return { backgroundImage: `url("${api.mediaUrl(media.thumbs)}")`, backgroundSize: `${cols * 100}% ${rows * 100}%`, backgroundPosition: `${x}% ${y}%`, ['--tile' as string]: media.thumbW / media.thumbH };
}
