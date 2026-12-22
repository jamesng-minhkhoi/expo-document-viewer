// Judges the non-PDF formats: what each file reported, and what the pixels show.
// Used by run-formats.mjs and recomputed by verify.mjs from the hashed trace and screenshots.
import fs from 'node:fs';
import { decodePng } from './png.mjs';

/** What each fixture must report. Text formats hold the search word three times, except where noted. */
export const EXPECTED = {
  'photo-rotated.jpg': { format: 'image', matches: 0, pages: [1, 1] },
  'clear.png': { format: 'image', matches: 0, pages: [1, 1] },
  'photo.heic': { format: 'image', matches: 0, pages: [1, 1] },
  'photo.webp': { format: 'image', matches: 0, pages: [1, 1] },
  'moving.gif': { format: 'gif', matches: 0, pages: [1, 1] },
  'notes.txt': { format: 'text', matches: 3, pages: [3, 5] },
  'notes-utf16.txt': { format: 'text', matches: 3, pages: [3, 5] },
  'notes-1252.txt': { format: 'text', matches: 3, pages: [1, 1] },
  'table.csv': { format: 'csv', matches: 3, pages: [1, 1] },
  'letter.rtf': { format: 'rtf', matches: 3, pages: [1, 1] },
  'report.docx': { format: 'docx', matches: 3, pages: [2, 3] },
  'report.docx#again': { format: 'docx', matches: 3, pages: [2, 3] },
  'sheet.xlsx': { format: 'xlsx', matches: 3, pages: [2, 2] },
  'old-word.doc': { error: 'UNSUPPORTED_FORMAT' },
  'slides.pptx': { error: 'UNSUPPORTED_FORMAT' },
  'broken.docx': { error: 'CORRUPT' },
  'unknown.bin': { error: 'UNSUPPORTED_FORMAT' },
};
/** Photographed on their own. The GIF is photographed several times. */
export const SHOTS = ['photo-rotated-jpg', 'clear-png', 'report-docx', 'sheet-xlsx', 'letter-rtf', 'notes-txt', 'table-csv'];
const TABLES = ['report-docx', 'letter-rtf', 'table-csv'];
export const GIF_SHOTS = 5;

const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 60);
const [RED, GREEN, BLUE, YELLOW] = [[255, 0, 0], [0, 160, 0], [0, 0, 255], [255, 220, 0]];

/** Center of all pixels of one color, as a fraction of the screen, or null. */
function center(png, color) {
  let [n, sx, sy] = [0, 0, 0];
  for (let y = 0; y < png.height; y += 3) {
    for (let x = 0; x < png.width; x += 3) {
      const i = (y * png.width + x) * 4;
      if (near([png.rgba[i], png.rgba[i + 1], png.rgba[i + 2]], color)) { n++; sx += x; sy += y; }
    }
  }
  return n < 200 ? null : { x: sx / n / png.width, y: sy / n / png.height };
}

/** A table line: a drawn stretch across much of the page, but not the page's own edge. */
function hasTableLine(png) {
  for (let y = 0; y < png.height; y++) {
    let run = 0;
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4;
      if (png.rgba[i] < 240) { run++; continue; }
      if (run > png.width * 0.3 && run < png.width * 0.9) return true;
      run = 0;
    }
  }
  return false;
}

/** Returns null when every format behaved as docs/api.md promises, otherwise the reason. */
export function checkFormats(file, trace) {
  for (const [name, want] of Object.entries(EXPECTED)) {
    const got = trace?.cases?.[name];
    if (!got) return `${name}: never ran`;
    if (want.error) {
      if (got.load || got.error !== want.error) return `${name}: expected only ${want.error}, got ${JSON.stringify(got)}`;
      if (got.thumbnail !== want.error) return `${name}: getDocumentInfo should fail with ${want.error}, got ${JSON.stringify(got.thumbnail)}`;
      continue;
    }
    if (got.error) return `${name}: failed with ${got.error}`;
    const { load } = got;
    if (load?.format !== want.format || load.truncated !== false) return `${name}: expected format ${want.format}, got ${JSON.stringify(load)}`;
    if (load.pageCount < want.pages[0] || load.pageCount > want.pages[1]) return `${name}: expected ${want.pages.join(' to ')} pages, got ${load.pageCount}`;
    if (load.hasTextLayer !== want.matches > 0) return `${name}: hasTextLayer is ${load.hasTextLayer}`;
    if (got.count !== want.matches) return `${name}: search found ${got.count}, expected ${want.matches}`;
    if (got.info?.pageCount !== load.pageCount) return `${name}: getDocumentInfo says ${got.info?.pageCount} pages, onLoad ${load.pageCount}`;
    if (!(got.thumbnail?.width > 0)) return `${name}: no thumbnail, got ${JSON.stringify(got.thumbnail)}`;
    if (!(got.firstPageMs > 0)) return `${name}: no first page time`;
  }
  for (const shot of ['photo-rotated-jpg', 'clear-png']) {
    const png = decodePng(fs.readFileSync(file(`${shot}.png`)));
    const [r, g, b, y] = [RED, GREEN, BLUE, YELLOW].map((c) => center(png, c));
    if (!r || !g || !b || !y) return `${shot}: a colored corner is missing on screen`;
    if (!(r.x < g.x && b.x < y.x && r.y < b.y && g.y < y.y)) return `${shot}: the picture is turned or mirrored`;
  }
  for (const shot of SHOTS.slice(2)) {
    const png = decodePng(fs.readFileSync(file(`${shot}.png`)));
    let dark = 0;
    for (let i = 0; i < png.rgba.length; i += 4) if (png.rgba[i] < 110 && png.rgba[i + 1] < 110) dark++;
    if (dark < 1500) return `${shot}: the page looks blank (${dark} dark pixels)`;
    if (TABLES.includes(shot) && !hasTableLine(png)) return `${shot}: the table has no lines`;
  }
  const frames = Array.from({ length: GIF_SHOTS }, (_, i) => decodePng(fs.readFileSync(file(`moving-gif-${i}.png`))));
  if (!frames.some((f) => center(f, RED)) || !frames.some((f) => center(f, BLUE))) return 'moving.gif: does not move';
  return null;
}
