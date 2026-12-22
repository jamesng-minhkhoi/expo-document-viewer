import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { encodePng } from './lib/png.mjs';
import { writeRunMeta } from './lib/run-meta.mjs';
import { EXPECTED, GIF_SHOTS, SHOTS } from './lib/formats.mjs';
import { sourceTree } from './lib/sourcetree.mjs';

const ROOT = process.cwd();
const VERIFY = path.join(ROOT, 'scripts/verify.mjs');
const GOLDEN_DIR = path.join(ROOT, 'conformance/golden');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makePng(w, h, fillFn) {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fillFn(x, y, w, h);
      const i = (y * w + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = a;
    }
  }
  return encodePng(w, h, rgba);
}

function writeManifest(evDir) {
  const files = {};
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(evDir, full).replace(/\\/g, '/');
      if (ent.isDirectory()) walk(full);
      else if (rel !== 'MANIFEST.json' && rel !== 'REPORT.md') {
        files[rel] = sha256(fs.readFileSync(full));
      }
    }
  }
  walk(evDir);
  fs.writeFileSync(path.join(evDir, 'MANIFEST.json'), JSON.stringify({ schemaVersion: 1, files }, null, 2));
}

const S1A_ITEMS = [
  'load-from-file-uri',
  'first-page-event-and-timing',
  'page-change-and-scale-events',
  'go-to-page',
  'host-supplied-insets',
  'hide-engine-chrome',
  'programmatic-search',
  'get-selected-text',
  'intercept-link-taps',
  'host-supplied-password',
  'thumbnails',
  'outline',
  'unmount-during-load',
];

const YELLOW = [255, 240, 140];
const ORANGE = [255, 184, 77];
/** Two highlighted lines on a white page. */
const twoMatches = (first, second) =>
  makePng(200, 1000, (x, y) => {
    if (x < 40 || x >= 100) return [250, 250, 250];
    if (y >= 400 && y < 420) return first;
    return y >= 440 && y < 460 ? second : [250, 250, 250];
  });

const pageAt = (barY, match = false) =>
  makePng(200, 1000, (x, y) => {
    if (y >= barY && y < barY + 40) return [31, 64, 115];
    if (match && y >= 500 && y < 520 && x >= 40 && x < 100) return ORANGE;
    return [250, 250, 250];
  });

const intent = (direction, atTop = false, atEnd = false) => ({ type: 'onScrollIntent', direction, atTop, atEnd });
const chromeTap = { type: 'onTap', x: 240, y: 420 };
/** What a correct module reports for the steps in scripts/lib/chrome.mjs. */
const CHROME_OK = {
  'swipe-down': [[intent('down')], 'hidden'],
  'swipe-down-again': [[], 'hidden'],
  'swipe-up': [[intent('up')], 'shown'],
  tap: [[chromeTap], 'hidden'],
  goto: [[{ type: 'onPageChange', page: 20 }], 'hidden'],
  'swipe-down-after-goto': [[intent('down')], 'hidden'],
  'to-end': [[intent('down'), intent('down', false, true)], 'shown'],
  'back-to-top': [[intent('up'), intent('up', true)], 'shown'],
  'double-tap': [[{ type: 'onScaleChange', scale: 2 }], 'shown'],
  'double-tap-back': [[{ type: 'onScaleChange', scale: 1 }], 'shown'],
};
function validChromeTrace(overrides = {}, links = []) {
  const events = Object.values({ ...CHROME_OK, ...overrides }).flatMap(([list, chrome], n) => [...list, { type: 'step', n, chrome }]);
  return {
    chrome: { width: 402, height: 874, events },
    'chrome-links': { events: [{ type: 'onLinkPress', url: 'https://example.com' }, { type: 'onLinkPress', page: 3 }, ...links] },
  };
}

/** What a correct module reports and draws for scripts/lib/formats.mjs. */
const validFormatsTrace = () => ({
  cases: Object.fromEntries(Object.entries(EXPECTED).map(([name, w]) => [name, w.error
    ? { error: w.error, thumbnail: w.error }
    : { load: { format: w.format, truncated: false, pageCount: w.pages[0], hasTextLayer: w.matches > 0 }, count: w.matches, info: { pageCount: w.pages[0] }, thumbnail: { width: 200, height: 260 }, firstPageMs: 5 }])),
});
const CORNERS = [[255, 0, 0], [0, 160, 0], [0, 0, 255], [255, 220, 0]];
/** Four colored corners in the order: top left, top right, bottom left, bottom right. */
const cornersShot = (order = [0, 1, 2, 3]) =>
  makePng(402, 874, (x, y) => (y > 200 && y < 700 && (y < 320 || y > 580) && (x < 100 || x > 300) ? CORNERS[order[(y > 580 ? 2 : 0) + (x > 300 ? 1 : 0)]] : [255, 255, 255]));
const tableShot = () => makePng(402, 874, (x, y) => (x > 40 && x < 300 && y > 300 && y < 320 ? [0, 0, 0] : [255, 255, 255]));
const flatShot = (color) => makePng(402, 874, (x, y) => (y > 300 && y < 500 ? color : [255, 255, 255]));

function seedValidBaseline(evDir) {
  const cleanTree = { ...sourceTree(ROOT), dirty: false };
  const baseRun = (exitCode = 0, overrides = {}) => ({
    command: 'selftest',
    cwd: ROOT,
    startedAt: '2026-12-22T00:00:00Z',
    endedAt: '2026-12-22T00:00:01Z',
    exitCode,
    gitSha: '0000000',
    sourceTree: cleanTree,
    toolVersions: { node: process.version },
    ...overrides,
  });

  // G-IOS-OPEN valid baseline
  const openDir = path.join(evDir, 'G-IOS-OPEN');
  fs.mkdirSync(openDir, { recursive: true });
  fs.writeFileSync(path.join(openDir, 'run.json'), JSON.stringify(baseRun(0)));
  fs.writeFileSync(path.join(openDir, 'output.log'), 'ok\n');
  fs.writeFileSync(path.join(openDir, 'crash-check.json'), JSON.stringify({ processAlive: true, newCrashReports: 0 }));
  fs.writeFileSync(path.join(openDir, 'negative-control.json'), JSON.stringify({ corruptEmittedOnLoad: false, assertionFailedAsExpected: true }));
  fs.writeFileSync(path.join(openDir, 'loading.png'), makePng(100, 100, () => [255, 255, 255]));
  fs.writeFileSync(path.join(openDir, 'screenshot.png'), makePng(100, 100, (x, y) => (y < 40 && x > 10 && x < 90 ? [30, 60, 110] : [250, 250, 250])));
  fs.writeFileSync(
    path.join(openDir, 'trace.json'),
    JSON.stringify({
      events: [
        { type: 'onLoad', pageCount: 1, hasTextLayer: true, hasOutline: false, isForm: false },
        { type: 'onFirstPageRendered', ms: 42 },
        { type: 'onPageChange', page: 0, pageCount: 1 },
      ],
      hasTextLayerByFixture: { 'single-page.pdf': true, 'no-text.pdf': false },
    })
  );

  // G-IOS-PASSWORD valid baseline
  const pwDir = path.join(evDir, 'G-IOS-PASSWORD');
  fs.mkdirSync(pwDir, { recursive: true });
  fs.writeFileSync(path.join(pwDir, 'run.json'), JSON.stringify(baseRun(0)));
  fs.writeFileSync(path.join(pwDir, 'output.log'), 'password flow ok (secret redacted)\n');
  fs.writeFileSync(path.join(pwDir, 'crash-check.json'), JSON.stringify({ processAlive: true, newCrashReports: 0 }));
  fs.writeFileSync(path.join(pwDir, 'negative-control.json'), JSON.stringify({ assertionFailedAsExpected: true }));
  fs.writeFileSync(
    path.join(pwDir, 'trace.json'),
    JSON.stringify({
      events: [
        { type: 'onPasswordRequired' },
        { type: 'onError', code: 'WRONG_PASSWORD' },
        { type: 'onLoad', pageCount: 1, hasTextLayer: true, hasOutline: false, isForm: false },
        { type: 'onFirstPageRendered', ms: 55 },
        { type: 'onPageChange', page: 0, pageCount: 1 },
      ],
    })
  );

  // G-IOS-VIEWPORT valid baseline: 200x1000 "screens" at pixelRatio 1, page header bar, one highlighted match
  const vpDir = path.join(evDir, 'G-IOS-VIEWPORT');
  fs.mkdirSync(vpDir, { recursive: true });
  fs.writeFileSync(path.join(vpDir, 'run.json'), JSON.stringify(baseRun(0)));
  fs.writeFileSync(path.join(vpDir, 'output.log'), 'ok\n');
  fs.writeFileSync(path.join(vpDir, 'crash-check.json'), JSON.stringify({ processAlive: true, newCrashReports: 0 }));
  fs.writeFileSync(path.join(vpDir, 'viewport-top-0.png'), pageAt(100));
  fs.writeFileSync(path.join(vpDir, 'viewport-top-120.png'), pageAt(220));
  fs.writeFileSync(path.join(vpDir, 'viewport-goto.png'), pageAt(230));
  fs.writeFileSync(path.join(vpDir, 'viewport-match.png'), pageAt(300, true));
  fs.writeFileSync(path.join(vpDir, 'viewport-match-same-page.png'), twoMatches(YELLOW, ORANGE));
  fs.writeFileSync(
    path.join(vpDir, 'trace.json'),
    JSON.stringify({
      'viewport-top-0': { pixelRatio: 1 },
      'viewport-top-120': { pixelRatio: 1 },
      'viewport-goto': { targetPage: 10, pageEvents: [{ type: 'onPageChange', page: 10, pageCount: 50 }] },
      'viewport-match': { match: { count: 3, index: 1, done: true } },
      'viewport-match-same-page': { match: { count: 100, index: 1, done: true } },
    })
  );

  // G-IOS-CHROME valid baseline
  const formatsDir = path.join(evDir, 'G-IOS-FORMATS');
  fs.mkdirSync(formatsDir, { recursive: true });
  fs.writeFileSync(path.join(formatsDir, 'run.json'), JSON.stringify(baseRun(0)));
  fs.writeFileSync(path.join(formatsDir, 'output.log'), 'ok\n');
  fs.writeFileSync(path.join(formatsDir, 'crash-check.json'), JSON.stringify({ processAlive: true, newCrashReports: 0 }));
  fs.writeFileSync(path.join(formatsDir, 'trace.json'), JSON.stringify(validFormatsTrace()));
  SHOTS.forEach((name, i) => fs.writeFileSync(path.join(formatsDir, `${name}.png`), i < 2 ? cornersShot() : tableShot()));
  for (let i = 0; i < GIF_SHOTS; i++) fs.writeFileSync(path.join(formatsDir, `moving-gif-${i}.png`), flatShot(i % 2 ? [255, 0, 0] : [0, 0, 255]));

  const chromeDir = path.join(evDir, 'G-IOS-CHROME');
  fs.mkdirSync(chromeDir, { recursive: true });
  fs.writeFileSync(path.join(chromeDir, 'run.json'), JSON.stringify(baseRun(0)));
  fs.writeFileSync(path.join(chromeDir, 'output.log'), 'ok\n');
  fs.writeFileSync(path.join(chromeDir, 'crash-check.json'), JSON.stringify({ processAlive: true, newCrashReports: 0 }));
  fs.writeFileSync(path.join(chromeDir, 'trace.json'), JSON.stringify(validChromeTrace()));

  // G-IOS-LINKS valid baseline (both external URL and internal page 3 taps present)
  const linksDir = path.join(evDir, 'G-IOS-LINKS');
  fs.mkdirSync(linksDir, { recursive: true });
  fs.writeFileSync(path.join(linksDir, 'run.json'), JSON.stringify(baseRun(0)));
  fs.writeFileSync(path.join(linksDir, 'output.log'), 'links ok\n');
  fs.writeFileSync(path.join(linksDir, 'crash-check.json'), JSON.stringify({ processAlive: true, newCrashReports: 0 }));
  fs.writeFileSync(path.join(linksDir, 'negative-control.json'), JSON.stringify({ assertionFailedAsExpected: true }));
  fs.writeFileSync(
    path.join(linksDir, 'trace.json'),
    JSON.stringify({
      moduleOpenedExternal: false,
      wordEvents: [{ type: 'onLinkPress', url: 'https://example.com/edv-test' }],
      events: [
        { type: 'onLinkPress', url: 'https://example.com/edv-test' },
        { type: 'onLinkPress', page: 3 },
      ],
    })
  );

  // G-S1A valid baseline
  const s1aDir = path.join(evDir, 'G-S1A');
  fs.mkdirSync(s1aDir, { recursive: true });
  fs.writeFileSync(path.join(s1aDir, 'run.json'), JSON.stringify(baseRun(0)));
  fs.writeFileSync(path.join(s1aDir, 'output.log'), 's1a ok\n');
  fs.writeFileSync(
    path.join(s1aDir, 's1a-checklist.json'),
    JSON.stringify({
      items: S1A_ITEMS.map((id) => ({
        id,
        status: 'PASS',
        evidencePath: 'evidence/G-IOS-OPEN/trace.json',
      })),
    })
  );

  writeManifest(evDir);
}

function runVerify(evDir, onlyGate) {
  const res = spawnSync(
    process.execPath,
    [VERIFY, '--evidence-dir', evDir, '--golden-dir', GOLDEN_DIR, '--only', onlyGate, '--json'],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(res.stdout);
  return { exitCode: res.status, result: parsed.results[0] };
}

function withTemp(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'edv-selftest-'));
  try {
    seedValidBaseline(tmp);
    return fn(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const cases = [];

function check(name, gateId, expectedStatuses, mutateFn) {
  const out = withTemp((tmp) => {
    mutateFn(tmp);
    return runVerify(tmp, gateId);
  });
  const ok = expectedStatuses.includes(out.result.status) && out.exitCode !== 0;
  cases.push({
    name,
    gateId,
    expected: expectedStatuses,
    actual: out.result.status,
    detail: out.result.detail,
    passed: ok,
  });
}

// 0. Sanity: untampered baseline MUST pass
{
  const out = withTemp((tmp) => runVerify(tmp, 'G-IOS-OPEN'));
  cases.push({
    name: 'baseline-valid-open-passes',
    gateId: 'G-IOS-OPEN',
    expected: ['PASS'],
    actual: out.result.status,
    detail: out.result.detail,
    passed: out.result.status === 'PASS' && out.exitCode === 0,
  });
}

{
  const out = withTemp((tmp) => runVerify(tmp, 'G-IOS-VIEWPORT'));
  cases.push({
    name: 'baseline-valid-viewport-passes',
    gateId: 'G-IOS-VIEWPORT',
    expected: ['PASS'],
    actual: out.result.status,
    detail: out.result.detail,
    passed: out.result.status === 'PASS' && out.exitCode === 0,
  });
}

// Things that are right in the events but wrong on screen
for (const [name, file, png] of [
  ['viewport-match-off-screen', 'viewport-match.png', () => pageAt(300)],
  ['viewport-inset-not-applied', 'viewport-top-120.png', () => pageAt(100)],
  ['viewport-current-match-color-not-moved', 'viewport-match-same-page.png', () => twoMatches(ORANGE, YELLOW)],
  ['viewport-current-match-not-marked', 'viewport-match-same-page.png', () => twoMatches(YELLOW, YELLOW)],
  ['viewport-goto-under-header', 'viewport-goto.png', () => pageAt(40)],
]) {
  check(name, 'G-IOS-VIEWPORT', ['FAIL'], (tmp) => {
    fs.writeFileSync(path.join(tmp, 'G-IOS-VIEWPORT', file), png());
    writeManifest(tmp);
  });
}
check('viewport-goto-reports-passing-pages', 'G-IOS-VIEWPORT', ['FAIL'], (tmp) => {
  const f = path.join(tmp, 'G-IOS-VIEWPORT/trace.json');
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  d['viewport-goto'].pageEvents.unshift({ type: 'onPageChange', page: 9, pageCount: 50 });
  fs.writeFileSync(f, JSON.stringify(d));
  writeManifest(tmp);
});

{
  const out = withTemp((tmp) => runVerify(tmp, 'G-IOS-CHROME'));
  cases.push({
    name: 'baseline-valid-chrome-passes',
    gateId: 'G-IOS-CHROME',
    expected: ['PASS'],
    actual: out.result.status,
    detail: out.result.detail,
    passed: out.result.status === 'PASS' && out.exitCode === 0,
  });
}
for (const [name, overrides, links] of [
  ['chrome-intent-repeats', { 'swipe-down-again': [[intent('down')], 'hidden'] }],
  ['chrome-goto-counts-as-scrolling', { goto: [[{ type: 'onPageChange', page: 20 }, intent('down')], 'hidden'] }],
  ['chrome-double-tap-also-taps', { 'double-tap': [[chromeTap, { type: 'onScaleChange', scale: 2 }], 'shown'] }],
  ['chrome-double-tap-did-not-zoom', { 'double-tap': [[], 'shown'] }],
  ['chrome-double-tap-zoom-snaps-back', { 'double-tap': [[{ type: 'onScaleChange', scale: 1 }], 'shown'] }],
  ['chrome-swipe-also-taps', { 'swipe-up': [[intent('up'), chromeTap], 'shown'] }],
  ['chrome-end-not-reported', { 'to-end': [[intent('down')], 'shown'] }],
  ['chrome-end-bounce-reports-up', { 'to-end': [[intent('down'), intent('down', false, true), intent('up')], 'shown'] }],
  ['chrome-link-also-taps', {}, [chromeTap]],
]) {
  check(name, 'G-IOS-CHROME', ['FAIL'], (tmp) => {
    fs.writeFileSync(path.join(tmp, 'G-IOS-CHROME/trace.json'), JSON.stringify(validChromeTrace(overrides, links)));
    writeManifest(tmp);
  });
}

{
  const out = withTemp((tmp) => runVerify(tmp, 'G-IOS-FORMATS'));
  cases.push({
    name: 'baseline-valid-formats-passes',
    gateId: 'G-IOS-FORMATS',
    expected: ['PASS'],
    actual: out.result.status,
    detail: out.result.detail,
    passed: out.result.status === 'PASS' && out.exitCode === 0,
  });
}
for (const [name, change] of [
  ['formats-word-search-finds-nothing', (c) => { c['report.docx'].count = 0; }],
  ['formats-old-word-pretends-to-open', (c) => { c['old-word.doc'] = c['report.docx']; }],
  ['formats-broken-file-wrong-error', (c) => { c['broken.docx'].error = 'INTERNAL'; }],
  ['formats-heic-missing', (c) => { delete c['photo.heic']; }],
  ['formats-wrong-format-name', (c) => { c['table.csv'].load.format = 'text'; }],
  ['formats-text-was-cut', (c) => { c['notes.txt'].load.truncated = true; }],
  ['formats-no-thumbnail', (c) => { c['sheet.xlsx'].thumbnail = 'INTERNAL'; }],
]) {
  check(name, 'G-IOS-FORMATS', ['FAIL'], (tmp) => {
    const trace = validFormatsTrace();
    change(trace.cases);
    fs.writeFileSync(path.join(tmp, 'G-IOS-FORMATS/trace.json'), JSON.stringify(trace));
    writeManifest(tmp);
  });
}
for (const [name, file, png] of [
  ['formats-photo-turned', 'photo-rotated-jpg.png', () => cornersShot([2, 0, 3, 1])],
  ['formats-photo-mirrored', 'clear-png.png', () => cornersShot([1, 0, 3, 2])],
  ['formats-table-without-lines', 'table-csv.png', () => flatShot([0, 0, 0])],
  ['formats-word-page-blank', 'report-docx.png', () => flatShot([250, 250, 250])],
]) {
  check(name, 'G-IOS-FORMATS', ['FAIL'], (tmp) => {
    fs.writeFileSync(path.join(tmp, 'G-IOS-FORMATS', file), png());
    writeManifest(tmp);
  });
}
check('formats-gif-stands-still', 'G-IOS-FORMATS', ['FAIL'], (tmp) => {
  for (let i = 0; i < GIF_SHOTS; i++) fs.writeFileSync(path.join(tmp, `G-IOS-FORMATS/moving-gif-${i}.png`), flatShot([255, 0, 0]));
  writeManifest(tmp);
});

// 1. Wrong hash in manifest
check('tampered-sha256-hash', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  fs.appendFileSync(path.join(tmp, 'G-IOS-OPEN/output.log'), 'tampered!\n');
});

// 1b. Text-layer flag wrong for the image-only fixture
check('open-no-text-flag-wrong', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  const f = path.join(tmp, 'G-IOS-OPEN/trace.json');
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  d.hasTextLayerByFixture['no-text.pdf'] = true;
  fs.writeFileSync(f, JSON.stringify(d));
  writeManifest(tmp);
});

// 2. Blank screenshot
check('blank-white-screenshot', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  fs.writeFileSync(path.join(tmp, 'G-IOS-OPEN/screenshot.png'), makePng(100, 100, () => [255, 255, 255]));
  writeManifest(tmp);
});

// 3. Screenshot identical to loading state
check('screenshot-matches-loading', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  const img = makePng(100, 100, (x, y) => (y < 40 ? [30, 60, 110] : [250, 250, 250]));
  fs.writeFileSync(path.join(tmp, 'G-IOS-OPEN/loading.png'), img);
  fs.writeFileSync(path.join(tmp, 'G-IOS-OPEN/screenshot.png'), img);
  writeManifest(tmp);
});

// 4. Reordered trace
check('reordered-open-trace', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  fs.writeFileSync(
    path.join(tmp, 'G-IOS-OPEN/trace.json'),
    JSON.stringify({
      events: [
        { type: 'onFirstPageRendered', ms: 42 },
        { type: 'onLoad', pageCount: 1, hasTextLayer: true, hasOutline: false, isForm: false },
        { type: 'onPageChange', page: 0, pageCount: 1 },
      ],
    })
  );
  writeManifest(tmp);
});

// 5. Missing required file
check('missing-trace-file', 'G-IOS-OPEN', ['FAIL', 'NOT_RUN'], (tmp) => {
  fs.unlinkSync(path.join(tmp, 'G-IOS-OPEN/trace.json'));
  writeManifest(tmp);
});

// 6. Missing entire gate directory
check('missing-gate-dir', 'G-IOS-OPEN', ['NOT_RUN'], (tmp) => {
  fs.rmSync(path.join(tmp, 'G-IOS-OPEN'), { recursive: true, force: true });
  writeManifest(tmp);
});

// 7. Password leaked in log
check('password-secret-leak', 'G-IOS-PASSWORD', ['FAIL'], (tmp) => {
  fs.appendFileSync(path.join(tmp, 'G-IOS-PASSWORD/output.log'), 'unlock(test-open-pw)\n');
  writeManifest(tmp);
});

// 8. Negative control violated
check('negative-control-violated', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  fs.writeFileSync(
    path.join(tmp, 'G-IOS-OPEN/negative-control.json'),
    JSON.stringify({ corruptEmittedOnLoad: true, assertionFailedAsExpected: false })
  );
  writeManifest(tmp);
});

// 9. Crash report present
check('crash-report-detected', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  fs.writeFileSync(
    path.join(tmp, 'G-IOS-OPEN/crash-check.json'),
    JSON.stringify({ processAlive: true, newCrashReports: 1 })
  );
  writeManifest(tmp);
});

// 10. Stale sourceTree in run.json (T7)
check('stale-source-tree', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  const runPath = path.join(tmp, 'G-IOS-OPEN/run.json');
  const run = JSON.parse(fs.readFileSync(runPath, 'utf8'));
  run.sourceTree.trees.src = '0000000000000000000000000000000000000000';
  fs.writeFileSync(runPath, JSON.stringify(run));
  writeManifest(tmp);
});

// 11. Dirty working tree recorded in run.json (T7)
check('dirty-source-tree', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  const runPath = path.join(tmp, 'G-IOS-OPEN/run.json');
  const run = JSON.parse(fs.readFileSync(runPath, 'utf8'));
  run.sourceTree.dirty = true;
  fs.writeFileSync(runPath, JSON.stringify(run));
  writeManifest(tmp);
});

// 12. S1a PASS row citing a source file instead of runtime artifact (T7)
check('s1a-pass-cites-source-file', 'G-S1A', ['FAIL'], (tmp) => {
  const checklistPath = path.join(tmp, 'G-S1A/s1a-checklist.json');
  const doc = JSON.parse(fs.readFileSync(checklistPath, 'utf8'));
  doc.items = doc.items.map((item) =>
    item.id === 'host-supplied-insets'
      ? { ...item, status: 'PASS', evidencePath: 'android/src/main/java/expo/modules/documentviewer/engine/AndroidPdfEngine.kt' }
      : item
  );
  fs.writeFileSync(checklistPath, JSON.stringify(doc));
  writeManifest(tmp);
});

// 13. Links trace with only one of the two taps (T7)
check('links-single-tap-only', 'G-IOS-LINKS', ['FAIL'], (tmp) => {
  fs.writeFileSync(
    path.join(tmp, 'G-IOS-LINKS/trace.json'),
    JSON.stringify({
      moduleOpenedExternal: false,
      wordEvents: [{ type: 'onLinkPress', url: 'https://example.com/edv-test' }],
      events: [
        { type: 'onLinkPress', url: 'https://example.com/edv-test' },
      ],
    })
  );
  writeManifest(tmp);
});

// 14. The PDF links work, the link in the Word file does not
check('links-word-link-lost', 'G-IOS-LINKS', ['FAIL'], (tmp) => {
  const file = path.join(tmp, 'G-IOS-LINKS/trace.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), wordEvents: [] }));
  writeManifest(tmp);
});

const passedCount = cases.filter((c) => c.passed).length;
const allPassed = passedCount === cases.length;

for (const c of cases) {
  console.log(`${c.passed ? 'PASS' : 'FAIL'}  ${c.name.padEnd(32)} actual=${c.actual}`);
}
console.log(`\nSelftest: ${passedCount}/${cases.length} passed`);

if (process.argv.includes('--record')) {
  const startedAt = new Date().toISOString();
  const outDir = path.join(ROOT, 'evidence/G-SELFTEST');
  fs.mkdirSync(outDir, { recursive: true });
  const log = cases.map((c) => `${c.passed ? 'PASS' : 'FAIL'} ${c.name} actual=${c.actual} (${c.detail})`).join('\n') + '\n';
  fs.writeFileSync(path.join(outDir, 'output.log'), log);
  fs.writeFileSync(path.join(outDir, 'selftest-result.json'), JSON.stringify({ cases, passedCount, totalCount: cases.length }, null, 2) + '\n');
  writeRunMeta('G-SELFTEST', {
    command: 'node scripts/verify.selftest.mjs --record',
    cwd: ROOT,
    startedAt,
    exitCode: allPassed ? 0 : 1,
  }, ROOT);
}

process.exit(allPassed ? 0 : 1);
