import { chromium, type Browser } from 'playwright-core';
import { PlainError } from '../errors';

/**
 * The intro card, name title and logo are drawn by a real browser from the same HTML and CSS the preview uses.
 * Any Chrome-family browser will do. They are tried in this order:
 *   1. the program named in GRAPHICS_BROWSER (in .env), when it is set;
 *   2. the Chromium that Playwright downloads (`npx playwright install chromium`);
 *   3. Google Chrome, then Microsoft Edge, where they are normally installed.
 */
export async function launchBrowser(): Promise<Browser> {
  const named = process.env.GRAPHICS_BROWSER?.trim();
  const tries: Parameters<typeof chromium.launch>[0][] = named
    ? [{ executablePath: named }]
    : [{}, { channel: 'chrome' }, { channel: 'msedge' }];
  let last: unknown;
  for (const options of tries) {
    try {
      return await chromium.launch({ headless: true, ...options });
    } catch (err) {
      last = err;
    }
  }
  throw new PlainError(
    named
      ? `The intro card, name title and logo are drawn by a browser, and the one named in GRAPHICS_BROWSER (${named}) did not start. Check that path, or remove the setting.`
      : 'The intro card, name title and logo are drawn by a browser, and none was found on this computer. Install Google Chrome, or run "npx playwright install chromium", then export again. To export now, switch the graphics off.',
    500, { cause: last },
  );
}
