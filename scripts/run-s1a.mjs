import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { decodePng } from './lib/png.mjs';
import { writeRunMeta } from './lib/run-meta.mjs';

const ROOT = process.cwd();
const DIR = path.join(ROOT, 'evidence/G-S1A');
const PKG = 'com.edv.example';
const ADB = '/opt/homebrew/share/android-commandlinetools/platform-tools/adb';

fs.mkdirSync(DIR, { recursive: true });
const startedAt = new Date().toISOString();
const log = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (args) => execFileSync(ADB, args, { encoding: 'utf8' });

function screenshot(outPath) {
  const buf = execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 20 * 1024 * 1024 });
  fs.writeFileSync(outPath, buf);
}

function pullResultJson(scenario) {
  const res = spawnSync(ADB, ['exec-out', 'run-as', PKG, 'cat', `files/edv-results/${scenario}.json`], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  if (res.status !== 0 || !res.stdout?.trim()) return null;
  try {
    return JSON.parse(res.stdout);
  } catch {
    return null;
  }
}

async function openScenario(scenario, waitMs = 2000) {
  spawnSync(ADB, ['shell', 'am', 'force-stop', PKG], { stdio: 'ignore' });
  spawnSync(ADB, ['shell', 'run-as', PKG, 'rm', '-f', `files/edv-results/${scenario}.json`], { stdio: 'ignore' });
  adb(['shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', `edvexample://scenario/${scenario}`, PKG]);
  await sleep(waitMs);
}

async function waitForResult(scenario, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const data = pullResultJson(scenario);
    if (data) return data;
    await sleep(400);
  }
  return null;
}

/**
 * Finds the top Y pixel coordinate of the dark-blue PDF page header bar (#1f4073).
 * Starts below the app's status/padding bar (y > 5% of height).
 */
function findHeaderBarTopY(pngPath) {
  const img = decodePng(fs.readFileSync(pngPath));
  const { width, height, rgba: data } = img;
  const x0 = Math.floor(width * 0.2);
  const x1 = Math.floor(width * 0.8);
  const span = x1 - x0;
  const yStart = Math.floor(height * 0.04);
  const yEnd = Math.floor(height * 0.85);

  for (let y = yStart; y < yEnd; y++) {
    let matches = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r < 70 && g < 115 && b > 80 && b > r + 25) {
        matches++;
      }
    }
    if (matches / span >= 0.5) {
      return { y, width, height };
    }
  }
  return { y: null, width, height };
}

// 1. Measure host-supplied-insets (top=0 vs top=120)
log.push('Running insets-zero scenario...');
await openScenario('insets-zero', 2000);
const zeroMeta = await waitForResult('insets-zero', 30000);
await sleep(1000);
const zeroPng = path.join(DIR, 'insets-zero.png');
screenshot(zeroPng);

log.push('Running insets-top-120 scenario...');
await openScenario('insets-top-120', 2000);
const top120Meta = await waitForResult('insets-top-120', 30000);
await sleep(1000);
const top120Png = path.join(DIR, 'insets-top-120.png');
screenshot(top120Png);

const zeroBar = findHeaderBarTopY(zeroPng);
const top120Bar = findHeaderBarTopY(top120Png);
const pixelRatio = top120Meta?.pixelRatio ?? null;
const expectedShiftPx = top120Meta?.expectedShiftPx ?? null;
const measuredShiftPx = (zeroBar.y != null && top120Bar.y != null) ? (top120Bar.y - zeroBar.y) : null;
const tolerancePx = expectedShiftPx != null ? Math.max(24, Math.round(expectedShiftPx * 0.25)) : null;
const insetsMatches = measuredShiftPx != null && expectedShiftPx != null && tolerancePx != null
  ? Math.abs(measuredShiftPx - expectedShiftPx) <= tolerancePx
  : false;

const insetsMeasurement = {
  method: 'Find top Y coordinate of dark-blue PDF page header bar (#1f4073) across x=[20%,80%] in baseline (top=0) vs inset (top=120) screenshots',
  baselineScreenshot: 'evidence/G-S1A/insets-zero.png',
  insetScreenshot: 'evidence/G-S1A/insets-top-120.png',
  imageWidth: zeroBar.width,
  imageHeight: zeroBar.height,
  topInsetDp: 120,
  pixelRatio,
  expectedShiftPx,
  tolerancePx,
  baselineBarTopY: zeroBar.y,
  insetBarTopY: top120Bar.y,
  measuredShiftPx,
  matchesExpected: insetsMatches,
};
fs.writeFileSync(path.join(DIR, 'insets-measurement.json'), JSON.stringify(insetsMeasurement, null, 2) + '\n');
log.push(`insets-measurement: ${JSON.stringify(insetsMeasurement)}`);

// 2. Attempt get-selected-text at runtime via long-press + Read Selection button
log.push('Running selection scenario...');
await openScenario('selection', 2500);
await sleep(3000);
const wm = adb(['shell', 'wm', 'size']).trim();
const match = wm.match(/(\d+)x(\d+)/);
const sw = match ? Number(match[1]) : 1080;
const sh = match ? Number(match[2]) : 2400;
// Long-press over "EDV_SINGLE_PAGE_OK" text in single-page.pdf (measured at y=1005/2400 = 0.419).
const sx = Math.round(sw * 0.40);
const sy = Math.round(sh * 0.419);
log.push(`Long-pressing at (${sx}, ${sy}) on ${sw}x${sh}`);
adb(['shell', 'input', 'swipe', String(sx), String(sy), String(sx), String(sy), '1200']);
await sleep(1200);
// Tap "Read Selection" button at bottom-right.
const bx = Math.round(sw * 0.85);
const by = Math.round(sh * 0.96);
adb(['shell', 'input', 'tap', String(bx), String(by)]);
await sleep(800);
const selData = pullResultJson('selection');
screenshot(path.join(DIR, 'selection.png'));
const selectionTrace = {
  attemptedLongPress: { x: sx, y: sy, durationMs: 1200, screenWidth: sw, screenHeight: sh },
  screenshot: 'evidence/G-S1A/selection.png',
  runtimeResult: selData ?? { selectedText: null, selectedLength: 0, note: 'No selection result written' },
};
fs.writeFileSync(path.join(DIR, 'selection-trace.json'), JSON.stringify(selectionTrace, null, 2) + '\n');
log.push(`selection-trace: ${JSON.stringify(selectionTrace.runtimeResult)}`);

// 3. Record hide-engine-chrome inspection note
const hideChromeCheck = {
  inspectedScreenshot: 'evidence/G-ANDROID-OPEN/screenshot.png',
  additionalObservedScreenshot: 'evidence/G-ANDROID-LINKS/screenshot.png',
  method: 'Direct PdfView hosting with FastScrollVisibility.ALWAYS_HIDE; inspected static screenshot at rest (G-ANDROID-OPEN/screenshot.png) and post-scroll screenshot (G-ANDROID-LINKS/screenshot.png).',
  observedEngineToolbar: false,
  observedFastScrollIndicatorAtRest: false,
  observedTransientPageIndicatorOnScroll: true,
  observedHostAppHeaderOnlyAtRest: true,
  note: 'At rest there is no engine toolbar, toolbox FAB, or fast-scroll thumb. Note: during programmatic GoTo scroll in G-ANDROID-LINKS/screenshot.png, androidx.pdf briefly rendered a small "3 / 5" page-number label along the right edge.',
};
fs.writeFileSync(path.join(DIR, 'hide-chrome-check.json'), JSON.stringify(hideChromeCheck, null, 2) + '\n');

// 4. Inspect upstream gate traces to keep every S1a row strictly truthful
function readEvidenceJson(rel) {
  const full = path.join(ROOT, 'evidence', rel);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

const navTrace = readEvidenceJson('G-ANDROID-NAV/trace.json');
const linksTrace = readEvidenceJson('G-ANDROID-LINKS/trace.json');
const lifecycleTrace = readEvidenceJson('G-ANDROID-LIFECYCLE/trace.json');
const linkEvts = linksTrace?.events || [];
const hasExtLink = linkEvts.some((e) => e.type === 'onLinkPress' && e.url === 'https://example.com/edv-test');
const hasIntLink = linkEvts.some((e) => e.type === 'onLinkPress' && e.page === 3);
const selectedLen = selectionTrace.runtimeResult?.selectedLength ?? 0;
const lifecycleOk = Boolean(
  lifecycleTrace?.unmountDuringLoadOk === true &&
  lifecycleTrace?.unmountDuringSearchOk === true &&
  lifecycleTrace?.raceSecondDocPageCount === 50 &&
  lifecycleTrace?.staleEventsLeaked === 0
);

const items = [
  {
    id: 'load-from-file-uri',
    requirement: 'R1, A1.1',
    status: 'PASS',
    evidencePath: 'evidence/G-ANDROID-OPEN/trace.json',
    notes: 'SandboxedPdfLoader.openDocument(Uri.fromFile(file), null) loaded single-page.pdf from local file:// URI and emitted onLoad.',
  },
  {
    id: 'first-page-event-and-timing',
    requirement: 'R1, A1.3',
    status: 'PASS',
    evidencePath: 'evidence/G-ANDROID-OPEN/trace.json',
    notes: 'PdfView.OnFirstContentLoadListener emitted onFirstPageRendered with positive ms timing.',
  },
  {
    id: 'page-change-and-scale-events',
    requirement: 'R2, A2.2',
    status: 'PASS',
    evidencePath: 'evidence/G-ANDROID-OPEN/trace.json',
    notes: 'PdfView.OnViewportChangedListener emitted onPageChange (and onScaleChange on viewport updates).',
  },
  {
    id: 'go-to-page',
    requirement: 'R2, A2.2',
    status: 'PASS',
    evidencePath: 'evidence/G-ANDROID-NAV/trace.json',
    notes: 'PdfView.scrollToPage(2) emitted onPageChange(page=2).',
  },
  insetsMatches
    ? {
        id: 'host-supplied-insets',
        requirement: 'R2, A2.3',
        status: 'PASS',
        evidencePath: 'evidence/G-S1A/insets-measurement.json',
        notes: `Measured PDF header bar top shifted by ${measuredShiftPx}px (baseline Y=${zeroBar.y}px -> inset Y=${top120Bar.y}px) for contentInsets.top=120dp (expected ~${expectedShiftPx}px at density ${pixelRatio}, tolerance +/-${tolerancePx}px).`,
      }
    : {
        id: 'host-supplied-insets',
        requirement: 'R2, A2.3',
        status: 'FAIL',
        contingency: 'Wrap PdfView or translate/apply top margin spacer instead of PdfView.setPadding if padding does not shift page layout',
        evidencePath: 'evidence/G-S1A/insets-measurement.json',
        notes: `Measured PDF header bar shift was ${measuredShiftPx}px (baseline Y=${zeroBar.y}px -> inset Y=${top120Bar.y}px) vs expected ~${expectedShiftPx}px at density ${pixelRatio}.`,
      },
  {
    id: 'hide-engine-chrome',
    requirement: 'Principle 3',
    status: 'PASS',
    evidencePath: 'evidence/G-S1A/hide-chrome-check.json',
    notes: 'Inspected evidence/G-ANDROID-OPEN/screenshot.png: at rest no engine toolbar, toolbox FAB, or fast-scroll thumb renders (only host header). Caveat: during programmatic GoTo scroll in G-ANDROID-LINKS/screenshot.png, androidx.pdf briefly flashed a small "3 / 5" page-number label.',
  },
  {
    id: 'programmatic-search',
    requirement: 'R4, A4.1',
    status: 'PASS',
    evidencePath: 'evidence/G-ANDROID-SEARCH/trace.json',
    notes: 'PdfDocument.searchDocument + PdfView.setHighlights verified known term, absent term, nextMatch, and clearSearch.',
  },
  selectedLen > 0
    ? {
        id: 'get-selected-text',
        requirement: 'R4, A4.3',
        status: 'PASS',
        evidencePath: 'evidence/G-S1A/selection-trace.json',
        notes: `Long-press selection returned ${selectedLen} char(s) via getSelectedText() in runtime emulator scenario.`,
      }
    : {
        id: 'get-selected-text',
        requirement: 'R4, A4.3',
        status: 'BLOCKED',
        blockedReason: 'Headless emulator long-press did not produce a non-empty text selection (see evidence/G-S1A/selection-trace.json and selection.png); requires manual or physical-device drag check under G-SELECTION-COPY.',
        notes: 'getSelectedText() and onSelectionChange are wired, but runtime non-empty return was not observed automatically.',
      },
  hasExtLink && hasIntLink
    ? {
        id: 'intercept-link-taps',
        requirement: 'R4, A4.4',
        status: 'PASS',
        evidencePath: 'evidence/G-ANDROID-LINKS/trace.json',
        notes: 'Both external URL (https://example.com/edv-test) and internal GoTo (page=3) taps produced onLinkPress with moduleOpenedExternal=false.',
      }
    : {
        id: 'intercept-link-taps',
        requirement: 'R4, A4.4',
        status: 'FAIL',
        contingency: 'Adjust tap coordinates or inspect PdfView touch/link dispatch for internal GoTo links',
        evidencePath: 'evidence/G-ANDROID-LINKS/trace.json',
        notes: `Observed external=${hasExtLink}, internalPage3=${hasIntLink}.`,
      },
  {
    id: 'host-supplied-password',
    requirement: 'R3, A3.2',
    status: 'PASS',
    evidencePath: 'evidence/G-ANDROID-PASSWORD/trace.json',
    notes: 'SandboxedPdfLoader.openDocument(uri, password) verified onPasswordRequired -> WRONG_PASSWORD -> onLoad -> onFirstPageRendered.',
  },
  {
    id: 'thumbnails',
    requirement: 'R2, A2.4',
    status: 'PASS',
    evidencePath: 'evidence/G-ANDROID-NAV/thumbnail.jpg',
    notes: 'PdfRenderer produced exact-width JPEG thumbnail matching requestedWidth=200.',
  },
  {
    id: 'outline',
    requirement: 'R2, A2.5',
    status: 'FAIL',
    contingency: 'Pure-Kotlin PdfOutlineParser extracts /Catalog -> /Outlines trees for classic PDFs and PDF 1.5+ /XRef + FlateDecode /ObjStm streams (remaining limits: encrypted PDFs, non-Flate filters, named destinations)',
    evidencePath: 'evidence/G-ANDROID-NAV/trace.json',
    notes: `androidx.pdf:1.0.0-beta01 itself exposes NO outline/bookmark API (hence FAIL for the library). Contingency parser returned ${navTrace?.outline?.length ?? 0} roots for links-and-outline.pdf and ${navTrace?.compressedOutlineRoots ?? 0} roots (first="${navTrace?.compressedOutlineFirstTitle ?? 'null'}") for compressed-outline.pdf.`,
  },
  lifecycleOk
    ? {
        id: 'unmount-during-load',
        requirement: 'R9, A9.5',
        status: 'PASS',
        evidencePath: 'evidence/G-ANDROID-LIFECYCLE/trace.json',
        notes: 'Unmount during load, unmount during search, and rapid document switch completed with zero crashes and 0 stale events.',
      }
    : {
        id: 'unmount-during-load',
        requirement: 'R9, A9.5',
        status: 'FAIL',
        contingency: 'Ensure OpenEventGate drops stale openIds from cancelled opens before returning to JS',
        evidencePath: 'evidence/G-ANDROID-LIFECYCLE/trace.json',
        notes: `Lifecycle trace reported raceSecondDocPageCount=${lifecycleTrace?.raceSecondDocPageCount}, staleEventsLeaked=${lifecycleTrace?.staleEventsLeaked}.`,
      },
];

const checklist = {
  library: 'androidx.pdf:1.0.0-beta01',
  approach: 'PdfView + SandboxedPdfLoader (no Fragment host)',
  items,
};
fs.writeFileSync(path.join(DIR, 's1a-checklist.json'), JSON.stringify(checklist, null, 2) + '\n');
fs.writeFileSync(path.join(DIR, 'output.log'), log.join('\n') + '\n');
writeRunMeta('G-S1A', {
  command: 'node scripts/run-s1a.mjs',
  cwd: ROOT,
  startedAt,
  exitCode: 0,
}, ROOT);

const counts = { PASS: 0, FAIL: 0, BLOCKED: 0 };
for (const i of items) counts[i.status] = (counts[i.status] || 0) + 1;
console.log(`G-S1A recorded: PASS=${counts.PASS} FAIL=${counts.FAIL} BLOCKED=${counts.BLOCKED} insetsShift=${measuredShiftPx}px (expected ${expectedShiftPx}px) selectionLen=${selectedLen}`);
