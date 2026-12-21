// Builds demo/night-sky.pdf (and a password-protected copy) from HTML with headless Chrome.
// Usage: node demo/make-guide.mjs     Needs Google Chrome; the locked copy needs macOS (swift + PDFKit).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const stars = (n, w, h) =>
  Array.from({ length: n }, () => `<circle cx="${(rnd() * w).toFixed(1)}" cy="${(rnd() * h).toFixed(1)}" r="${(0.4 + rnd() ** 3 * 2).toFixed(2)}" fill="#fff" opacity="${(0.3 + rnd() * 0.7).toFixed(2)}"/>`).join('');
const sky = (inner, h = 300) =>
  `<svg class="sky" viewBox="0 0 612 ${h}"><rect width="612" height="${h}" fill="#101b3b"/>${stars(110, 612, h)}${inner}</svg>`;
const figure = (pts, lines) =>
  lines.map(([a, b]) => `<line x1="${pts[a][0]}" y1="${pts[a][1]}" x2="${pts[b][0]}" y2="${pts[b][1]}" stroke="#f3c969" stroke-width="1.6" opacity=".75"/>`).join('') +
  pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5" fill="#fff3d1"/>`).join('');

const orion = figure([[240, 60], [365, 75], [275, 150], [303, 144], [331, 138], [255, 245], [385, 232]], [[0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6], [0, 1], [5, 6]]);
const dipper = figure([[130, 90], [205, 110], [270, 140], [335, 165], [350, 235], [455, 240], [470, 160]], [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]]);
const saturn = `<ellipse cx="306" cy="150" rx="165" ry="38" fill="none" stroke="#e9cf9b" stroke-width="13" opacity=".8" transform="rotate(-14 306 150)"/><circle cx="306" cy="150" r="78" fill="#e2b873"/><path d="M146 190 A165 38 -14 0 0 466 110" fill="none" stroke="#f4dfb4" stroke-width="13"/>`;
const meteors = [[420, 30, 250, 140], [540, 70, 410, 155], [260, 40, 130, 124], [480, 170, 350, 255], [200, 170, 90, 241]]
  .map(([a, b, c, d]) => `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="url(#m)" stroke-width="3" stroke-linecap="round"/>`).join('');
const mdef = `<defs><linearGradient id="m" gradientUnits="userSpaceOnUse" x1="500" y1="0" x2="120" y2="260"><stop offset="0" stop-color="#fff" stop-opacity=".15"/><stop offset="1" stop-color="#fff"/></linearGradient></defs>`;
const phases = [0, 1, 2, 3, 4].map((i) => {
  const x = 86 + i * 110;
  const [rx, sweep] = [[42, 0], [20, 0], [0, 0], [20, 1], [42, 1]][i];
  return `<circle cx="${x}" cy="150" r="42" fill="#1c2a55"/><path d="M${x} 108A42 42 0 0 1 ${x} 192A${rx} 42 0 0 ${sweep} ${x} 108" fill="#f6ecd2"/>`;
}).join('');

const page = (h, art, body) => `<section><div class="art">${art}</div><div class="body"><h1>${h}</h1>${body}</div></section>`;
const html = `<!doctype html><meta charset="utf-8"><title>Stargazing</title><style>
@page{size:612px 792px;margin:0}*{box-sizing:border-box}body{margin:0;font:17px/1.55 Georgia,serif;color:#1d2440;-webkit-print-color-adjust:exact}
section{width:612px;height:792px;page-break-after:always;overflow:hidden;background:#fffdf7}section:last-child{page-break-after:auto}
.sky{display:block;width:612px}.body{padding:34px 54px}h1{font-size:38px;line-height:1.1;margin:0 0 16px;letter-spacing:-.5px}p{margin:0 0 14px}
table{width:100%;border-collapse:collapse;font-size:16px;margin-top:8px}td,th{padding:9px 0;border-bottom:1px solid #d9d4c4;text-align:left}a{color:#2b4fb8}
.cover{background:#101b3b;color:#fff;position:relative}.cover svg{position:absolute;inset:0}.cover .t{position:absolute;left:54px;bottom:70px}.cover h1{font-size:76px;line-height:.98;margin:0 0 18px}.cover p{color:#f3c969;font-size:21px;margin:0}
</style>
<section class="cover"><svg viewBox="0 0 612 792" width="612" height="792">${stars(320, 612, 792)}<g transform="translate(-6 90) scale(1.02)">${orion}</g></svg><div class="t"><h1>Stargazing</h1><p>A field guide for clear evenings</p></div></section>
${page('Finding your way', sky(dipper), `<p>Start with the Big Dipper. Seven bright stars draw a ladle that never sets for most of the northern hemisphere.</p><p>Follow the two stars at the end of the bowl upward and you reach Polaris, the North Star. It sits almost exactly above the pole, so the whole sky appears to turn around it.</p><p>Give your eyes twenty minutes in the dark before you judge how much you can see. A meteor, a faint cluster or the Milky Way will all wait for you.</p>`)}
${page('Orion the hunter', sky(orion), `<p>Three stars in a short straight row make the belt. Nothing else in the winter sky looks like it.</p><p>Above the belt, Betelgeuse glows orange: a red supergiant near the end of its life. Below, Rigel shines blue-white and far hotter.</p><p>Under the belt hangs a soft smudge. That is the Orion Nebula, a cloud where new stars are forming, visible without a telescope.</p>`)}
${page('Planets to look for', sky(saturn), `<p>Planets do not twinkle the way stars do, and they keep to one band across the sky, the ecliptic.</p><table><tr><th>Planet</th><th>What you see</th><th>You need</th></tr><tr><td>Venus</td><td>Brilliant white, near sunset or sunrise</td><td>Eyes</td></tr><tr><td>Jupiter</td><td>Four large moons in a line</td><td>Binoculars</td></tr><tr><td>Saturn</td><td>The rings, tilted</td><td>Small telescope</td></tr><tr><td>Mars</td><td>A steady rust-red point</td><td>Eyes</td></tr></table>`)}
${page('Meteor showers', sky(mdef + meteors), `<p>A meteor is a grain of comet dust burning up high above you. When Earth crosses a trail of it, you get a meteor shower.</p><table><tr><th>Shower</th><th>Peak</th><th>Known for</th></tr><tr><td>Perseids</td><td>Mid August</td><td>Warm nights, bright trails</td></tr><tr><td>Geminids</td><td>Mid December</td><td>The richest meteor shower of the year</td></tr><tr><td>Quadrantids</td><td>Early January</td><td>A short, sharp peak</td></tr></table>`)}
${page('Phases of the Moon', sky(phases), `<p>The Moon takes about twenty-nine and a half days to run through its phases.</p><p>Full moon is the worst time to look for a faint meteor, and the worst time to study craters. Look along the line between light and dark instead, where long shadows pick out every ridge.</p><p>Read more at <a href="https://science.nasa.gov/moon/">science.nasa.gov/moon</a>.</p>`)}`;

const tmp = path.join(os.tmpdir(), 'edv-night-sky.html');
const out = path.join(here, 'night-sky.pdf');
fs.writeFileSync(tmp, html);
execFileSync(CHROME, ['--headless', '--disable-gpu', '--no-pdf-header-footer', '--generate-pdf-document-outline', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'edv-chrome-'))}`, `--print-to-pdf=${out}`, `file://${tmp}`], { stdio: 'ignore', timeout: 60000 });
const swift = path.join(os.tmpdir(), 'edv-lock.swift');
fs.writeFileSync(swift, `import PDFKit
let a = CommandLine.arguments
PDFDocument(url: URL(fileURLWithPath: a[1]))!.write(to: URL(fileURLWithPath: a[2]), withOptions: [.userPasswordOption: "stars", .ownerPasswordOption: "stars"])
let d = PDFDocument(url: URL(fileURLWithPath: a[1]))!
print("pages", d.pageCount, "outline", d.outlineRoot?.numberOfChildren ?? 0)
`);
execFileSync('swift', [swift, out, path.join(here, 'night-sky-locked.pdf')], { stdio: 'inherit' });
