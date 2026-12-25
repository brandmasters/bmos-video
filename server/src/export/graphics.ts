import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';
import type { Page } from 'playwright-core';
import { graphicEasesIn, type Brand, type Graphic } from '@bmv/shared';
import { REPO } from '../config';
import { PlainError } from '../errors';
import { launchBrowser } from './browser';

/**
 * Brand graphics at export: the intro card, the name title and the logo.
 *
 * The preview draws them with `web/src/graphics/templates.tsx`, its CSS and `web/public/kit/kit.css`. The export uses
 * those very files: the template module is bundled as it stands, its markup is put in a page the size of the finished
 * video, and a headless browser takes transparent pictures of each graphic. The 300 ms ease in and out is the CSS
 * transition itself, stopped at each frame's moment, so nothing about a graphic's look or motion is written twice.
 *
 * ffmpeg then lays each graphic over the video as one or two short runs of pictures, a picture a frame (`GraphicLayer`).
 */

const TEMPLATES = 'web/src/graphics/templates.tsx';
const TEMPLATES_CSS = 'web/src/graphics/templates.css';
const KIT_DIR = 'web/public/kit';
/** An address that exists only inside the page: everything it asks for is answered from the files above, and nothing else is let through. */
const ORIGIN = 'http://graphics.invalid';
/** The intro card is drawn last, so it covers the logo and the title while it is up (as in the preview's GraphicsOverlay). */
const ORDER = { logo: 0, title: 1, intro: 2 } as const;
const TYPES: Record<string, string> = { '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.png': 'image/png' };

/**
 * One run of pictures for ffmpeg, one picture per frame of the finished video. Frame numbers count frames of that video.
 * A graphic is one or two runs: coming in and staying (`hold`), then going out.
 */
export interface GraphicLayer {
  kind: Graphic['kind'];
  /** The pictures as ffmpeg names a numbered run, e.g. `gfx-0-a%03d.png`, counted from 1. A short name inside the export folder. */
  pattern: string;
  count: number;
  /** Where the pictures sit in the frame. Even numbers, so colour lines up with the video's. */
  x: number;
  y: number;
  /** The frame the first picture is shown on, and the first frame the run is gone again (null: it stays to the end). */
  from: number;
  to: number | null;
  /** The last picture stays up until `to`. */
  hold: boolean;
  /** Every file written for this run, to clear away afterwards. */
  files: string[];
}

export interface GraphicsJob {
  graphics: Graphic[];
  brand: Brand;
  frame: { width: number; height: number };
  /** The shape being made ("16:9" | "9:16" | "1:1") when it differs from the recording's own; the templates draw larger on square and tall. */
  shape?: string;
  fps: number;
  /** Length of the finished video. */
  seconds: number;
  /** The folder ffmpeg runs in. */
  dir: string;
}

type Markup = (graphics: Graphic[], brand: Brand, shape?: string) => string;

/** The preview's own template module, bundled with React's "to HTML" renderer. Built fresh each time, so it cannot go stale. */
async function templates(): Promise<Markup> {
  const made = await build({
    stdin: {
      resolveDir: REPO, loader: 'js', sourcefile: 'graphics-entry.js',
      contents: `
        import { createElement as h } from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { GraphicsFrame, GraphicView } from './${TEMPLATES}';
        export const markup = (graphics, brand, shape) => renderToStaticMarkup(
          h(GraphicsFrame, { shape }, graphics.map(g => h(GraphicView, { key: g.id, graphic: g, brand, on: false }))));`,
    },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
  });
  const module = { exports: {} as { markup?: Markup } };
  new Function('module', 'exports', 'require', made.outputFiles[0]!.text)(module, module.exports, createRequire(import.meta.url));
  if (!module.exports.markup) throw new Error('The graphics templates did not load.');
  return module.exports.markup;
}

function pageHtml(markup: string, width: number, height: number): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/kit/kit.css"><link rel="stylesheet" href="/graphics/templates.css">
<style>html,body{background:transparent!important;overflow:hidden}#frame{position:fixed;left:0;top:0;width:${width}px;height:${height}px}</style>
</head><body><div id="frame">${markup}</div></body></html>`;
}

/** Opens the page with the graphics in it, all switched off. Only the kit's own files can be loaded. */
async function openPage(page: Page, html: string): Promise<void> {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    const file = url.pathname === '/graphics/templates.css' ? path.join(REPO, TEMPLATES_CSS)
      : /^\/kit\/[\w.-]+$/.test(url.pathname) ? path.join(REPO, KIT_DIR, path.basename(url.pathname)) : null;
    const body = file ? await fs.readFile(file).catch(() => null) : null;
    return body ? route.fulfill({ contentType: TYPES[path.extname(file!)] ?? 'application/octet-stream', body }) : route.fulfill({ status: 404, body: '' });
  });
  await page.goto(`${ORIGIN}/`);
  // Every weight the graphics use, and every picture, must be in before the first picture is taken.
  await page.evaluate(async () => {
    await Promise.all(['400', '700'].map(w => document.fonts.load(`${w} 20px Inter`)));
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode().catch(() => undefined)));
  });
}

/** The page's side of the work: switch a graphic, and hold its CSS transition at a chosen moment. */
const inPage = {
  /** Switches a graphic on or off and stops its transition at the start. Returns the transition's length in milliseconds. */
  start: ([id, on]: [string, boolean]): number => {
    const el = document.querySelector<HTMLElement>(`[data-graphic="${id}"]`)!;
    void getComputedStyle(el).opacity;
    el.setAttribute('data-on', String(on));
    void getComputedStyle(el).opacity;
    const moving = el.getAnimations();
    moving.forEach(a => { a.pause(); a.currentTime = 0; });
    return Math.max(0, ...moving.map(a => Number(a.effect?.getComputedTiming().endTime ?? 0)));
  },
  at: ([id, ms]: [string, number]): void => {
    document.querySelector<HTMLElement>(`[data-graphic="${id}"]`)!.getAnimations().forEach(a => { a.currentTime = ms; });
  },
  finish: (id: string): void => {
    document.querySelector<HTMLElement>(`[data-graphic="${id}"]`)!.getAnimations().forEach(a => a.finish());
  },
  box: (id: string): { x: number; y: number; width: number; height: number } => {
    const r = document.querySelector<HTMLElement>(`[data-graphic="${id}"]`)!.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  },
};

interface Clip { x: number; y: number; width: number; height: number }

/** The smallest even-edged box inside the frame that holds every given box. */
function around(boxes: Clip[], frame: { width: number; height: number }): Clip {
  const down = (n: number) => Math.max(0, Math.floor((n - 1) / 2) * 2);
  const x = down(Math.min(...boxes.map(b => b.x))), y = down(Math.min(...boxes.map(b => b.y)));
  const right = Math.min(frame.width, Math.ceil(Math.max(...boxes.map(b => b.x + b.width)) + 1));
  const bottom = Math.min(frame.height, Math.ceil(Math.max(...boxes.map(b => b.y + b.height)) + 1));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

/** When each graphic is seen, in whole frames of the finished video. */
export function graphicFrames(g: Pick<Graphic, 'startOut' | 'endOut'>, fps: number, seconds: number): { start: number; end: number; toEnd: boolean } | null {
  const total = Math.round(seconds * fps);
  const start = Math.max(0, Math.round(g.startOut * fps));
  // A graphic whose end reaches the end of the video stays on the last frame (the same rule as `graphicOn` in shared).
  const toEnd = g.endOut >= seconds - 0.0005;
  const end = toEnd ? total : Math.round(g.endOut * fps);
  return start < total && end > start ? { start, end, toEnd } : null;
}

/**
 * Draws every graphic of the document for one export. Returns them in drawing order (logo, title, intro on top).
 * A graphic that starts on the first frame is simply there, as in the preview; any other eases in. One that runs to the
 * end of the video never eases out.
 */
export async function renderGraphics(job: GraphicsJob): Promise<GraphicLayer[]> {
  const { frame, fps, dir } = job;
  const wanted = job.graphics
    .map(g => ({ g, when: graphicFrames(g, fps, job.seconds) }))
    .filter((x): x is { g: Graphic; when: NonNullable<ReturnType<typeof graphicFrames>> } => x.when !== null)
    .sort((a, b) => ORDER[a.g.kind] - ORDER[b.g.kind]);
  if (!wanted.length) return [];

  const markup = (await templates())(wanted.map(x => x.g), job.brand, job.shape);
  const browser = await launchBrowser();
  const layers: GraphicLayer[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: frame.width, height: frame.height }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
    await openPage(page, pageHtml(markup, frame.width, frame.height));
    const each = 1000 / fps;

    for (const [i, { g, when }] of wanted.entries()) {
      let clip: Clip | null = null;
      const run = (letter: string) => ({ pattern: `gfx-${i}-${letter}%03d.png`, files: [] as string[] });
      const shoot = async (into: { pattern: string; files: string[] }): Promise<void> => {
        const name = into.pattern.replace('%03d', String(into.files.length + 1).padStart(3, '0'));
        await fs.writeFile(path.join(dir, name), await page.screenshot({ type: 'png', omitBackground: true, clip: clip!, animations: 'allow', caret: 'initial' }));
        into.files.push(name);
      };
      const hold = (ms: number) => page.evaluate(inPage.at, [g.id, ms] as [string, number]);

      // Coming in. The frame at the graphic's start is the transition's first moment: nothing to see yet.
      const easeIn = graphicEasesIn(g, fps);
      const inMs = await page.evaluate(inPage.start, [g.id, true] as [string, boolean]);
      const before = await page.evaluate(inPage.box, g.id);
      // A transition held at its very end is over and lets go, so the end is measured a hair before it.
      await hold(inMs - 0.001);
      clip = around([before, await page.evaluate(inPage.box, g.id)], frame);
      const coming = run('a');
      if (easeIn) {
        for (let k = 1; k * each < inMs - 0.01; k++) { await hold(k * each); await shoot(coming); }
      }
      // Fully on, up to and including the frame at its end.
      await page.evaluate(inPage.finish, g.id);
      await shoot(coming);
      const first = easeIn ? when.start + 1 : when.start;
      const gone = when.toEnd ? null : Math.max(first + coming.files.length, when.end + 1);
      layers.push({ kind: g.kind, ...coming, count: coming.files.length, x: clip.x, y: clip.y, from: first, to: gone, hold: true });

      // Going out, after its end.
      const outMs = await page.evaluate(inPage.start, [g.id, false] as [string, boolean]);
      if (gone !== null) {
        const going = run('b');
        for (let k = 1; k * each < outMs - 0.01; k++) { await hold(k * each); await shoot(going); }
        if (going.files.length) layers.push({ kind: g.kind, ...going, count: going.files.length, x: clip.x, y: clip.y, from: gone, to: gone + going.files.length, hold: false });
      }
      await page.evaluate(inPage.finish, g.id);
    }
  } catch (err) {
    await clearGraphics(dir);
    throw err instanceof PlainError ? err : new PlainError('The intro card, name title or logo could not be drawn. Try the export again.', 500, { cause: err });
  } finally {
    await browser.close().catch(() => undefined);
  }
  return layers;
}

/** Clears away every picture an export drew, including those of an export that was cut short. */
export async function clearGraphics(dir: string): Promise<void> {
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter(f => GRAPHIC_FILE.test(f));
  await Promise.all(names.map(f => fs.rm(path.join(dir, f), { force: true })));
}

export const GRAPHIC_FILE = /^gfx-\d+-[ab]\d{3}\.png$/;
