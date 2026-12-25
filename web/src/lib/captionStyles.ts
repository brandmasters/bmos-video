import { CAPTION_STYLE_NAMES, type CaptionStyleId } from '@bmv/shared';

export const CAPTION_STYLES: Record<CaptionStyleId, string> = CAPTION_STYLE_NAMES;

export const CAPTION_STYLE_IDS = Object.keys(CAPTION_STYLES) as CaptionStyleId[];
