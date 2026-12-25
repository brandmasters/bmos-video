import type { CaptionStyleId } from '@bmv/shared';

export const CAPTION_STYLES: Record<CaptionStyleId, string> = {
  'clean-line': 'Clean line',
  'word-by-word': 'Word by word',
  'bold-pop': 'Bold pop',
};

export const CAPTION_STYLE_IDS = Object.keys(CAPTION_STYLES) as CaptionStyleId[];
