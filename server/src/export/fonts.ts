import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import opentype from 'opentype.js';
import { decompress } from 'wawoff2';
import { config } from '../config';

/** A caption typeface: its name as libass looks it up, and a ruler for laying text out before it is drawn. */
export interface CaptionFont {
  family: string;
  /** Width in pixels of `text` set at `px` (CSS font-size). */
  width(text: string, px: number): number;
  /** The ASS "Fontsize" that draws letters the same size as CSS `font-size: px`. */
  assSize(px: number): number;
}

export interface CaptionFonts { semibold: CaptionFont; extrabold: CaptionFont }

const require = createRequire(import.meta.url);

/**
 * The design's Inter file (design/kit/inter.woff2) is one variable font, and libass can only draw its regular weight.
 * So the two weights the captions use (600 and 800) come from the same Inter release as separate files,
 * unpacked from WOFF2 to TrueType once and kept in the media folder.
 */
async function load(weight: 600 | 800, family: string): Promise<CaptionFont> {
  const file = path.join(config.fontsDir, `Inter-${weight}.ttf`);
  let ttf = await fs.readFile(file).catch(() => null);
  if (!ttf) {
    const woff2 = await fs.readFile(require.resolve(`@fontsource/inter/files/inter-latin-${weight}-normal.woff2`));
    ttf = Buffer.from(await decompress(woff2));
    await fs.mkdir(config.fontsDir, { recursive: true });
    await fs.writeFile(file, ttf);
  }
  const font = opentype.parse(ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.length));
  // libass sizes a font by its full line (the font's "win" ascent + descent), CSS by its em square. Measured: they match to 1%.
  const line = (font.tables.os2!.usWinAscent + font.tables.os2!.usWinDescent) / font.unitsPerEm;
  return {
    family,
    width: (text, px) => font.getAdvanceWidth(text, px),
    assSize: px => px * line,
  };
}

let fonts: Promise<CaptionFonts> | null = null;

export function captionFonts(): Promise<CaptionFonts> {
  fonts ??= Promise.all([load(600, 'Inter SemiBold'), load(800, 'Inter ExtraBold')]).then(([semibold, extrabold]) => ({ semibold, extrabold }));
  return fonts;
}
