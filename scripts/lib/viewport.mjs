// Pixel measurements for the viewport gates. verify.mjs recomputes these from the hashed screenshots.
import fs from 'node:fs';
import { decodePng } from './png.mjs';

/** Number of pixels in the current-match highlight color (#ffb84d, with tolerance for display color profiles). */
export function countCurrentMatchPixels(pngPath) {
  const { width, height, rgba } = decodePng(fs.readFileSync(pngPath));
  let n = 0;
  for (let i = 0; i < width * height * 4; i += 4) {
    if (rgba[i] > 235 && Math.abs(rgba[i + 1] - 184) < 22 && Math.abs(rgba[i + 2] - 77) < 35) n++;
  }
  return n;
}

/** Top Y of the first dark-blue page header bar below `fromY`, or null. */
export function headerBarTopY(pngPath, fromY = 0) {
  const { width, height, rgba } = decodePng(fs.readFileSync(pngPath));
  const x0 = Math.floor(width * 0.2);
  const x1 = Math.floor(width * 0.8);
  for (let y = Math.max(fromY, Math.floor(height * 0.03)); y < height * 0.85; y++) {
    let hits = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      if (rgba[i] < 70 && rgba[i + 1] < 115 && rgba[i + 2] > 80 && rgba[i + 2] > rgba[i] + 25) hits++;
    }
    if (hits / (x1 - x0) >= 0.5) return y;
  }
  return null;
}

// Measured on a long document: engines center a document that is shorter than the screen.
export const VIEWPORT_SHOTS = ['viewport-top-0', 'viewport-top-120', 'viewport-goto', 'viewport-match'];

/** Returns null when everything on screen is where the API promises, otherwise the reason. */
export function checkViewport(file, meta) {
  const ratio = meta['viewport-top-120']?.pixelRatio;
  if (!ratio) return 'missing pixelRatio';
  const zero = headerBarTopY(file('viewport-top-0.png'));
  const inset = headerBarTopY(file('viewport-top-120.png'));
  if (zero == null || inset == null) return `page header not found (inset 0: ${zero}, inset 120: ${inset})`;
  if (Math.abs(inset - zero - 120 * ratio) > 4) return `contentInsets.top=120 moved the page ${inset - zero}px, expected ${120 * ratio}px`;

  // After goToPage the page's top edge sits at the inset, so its header bar is as far below it as on page 1.
  const goto = meta['viewport-goto'];
  const pages = (goto?.pageEvents || []).map((e) => e.page);
  if (pages.length !== 1 || pages[0] !== goto.targetPage) return `goToPage(${goto?.targetPage}) must report that page once, got ${JSON.stringify(pages)}`;
  const gotoBar = headerBarTopY(file('viewport-goto.png'));
  if (gotoBar == null || Math.abs(gotoBar - inset) > 12 * ratio) return `goToPage left the page header at ${gotoBar}px, expected near ${inset}px`;

  const match = meta['viewport-match']?.match;
  if (!match || match.index !== 1) return `nextMatch should be on index 1, got ${JSON.stringify(match)}`;
  const px = countCurrentMatchPixels(file('viewport-match.png'));
  if (px < 400) return `current match is not visible on screen after nextMatch (${px} highlight pixels)`;
  return null;
}
