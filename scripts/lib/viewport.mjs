// Pixel measurements for the viewport gates. verify.mjs recomputes these from the hashed screenshots.
import fs from 'node:fs';
import { decodePng } from './png.mjs';

const CURRENT_MATCH = [184, 77]; // #ffb84d
const OTHER_MATCH = [240, 140]; // #fff08c

/** Pixels in a highlight color (with tolerance for display color profiles), and the first row that has them. */
export function highlightPixels(pngPath, [green, blue]) {
  const { width, height, rgba } = decodePng(fs.readFileSync(pngPath));
  let count = 0;
  let topY = null;
  for (let i = 0; i < width * height * 4; i += 4) {
    if (rgba[i] > 235 && Math.abs(rgba[i + 1] - green) < 22 && Math.abs(rgba[i + 2] - blue) < 35) {
      count++;
      topY ??= Math.floor(i / 4 / width);
    }
  }
  return { count, topY };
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
export const VIEWPORT_SHOTS = ['viewport-top-0', 'viewport-top-120', 'viewport-goto', 'viewport-match', 'viewport-match-same-page'];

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
  const px = highlightPixels(file('viewport-match.png'), CURRENT_MATCH).count;
  if (px < 400) return `current match is not visible on screen after nextMatch (${px} highlight pixels)`;

  // Second match on a page that is already drawn: the first turns yellow, the one on the line below turns orange.
  const same = meta['viewport-match-same-page']?.match;
  if (!same || same.index !== 1) return `nextMatch on the same page should be on index 1, got ${JSON.stringify(same)}`;
  const current = highlightPixels(file('viewport-match-same-page.png'), CURRENT_MATCH);
  const other = highlightPixels(file('viewport-match-same-page.png'), OTHER_MATCH);
  if (current.count < 400 || other.count < 400 || other.topY >= current.topY) {
    return `nextMatch did not move the current-match color down the page (current ${JSON.stringify(current)}, other ${JSON.stringify(other)})`;
  }
  return null;
}
