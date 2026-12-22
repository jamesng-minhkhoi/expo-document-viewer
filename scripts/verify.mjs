import crypto from 'node:crypto';
import { diffSourceTree, sourceTree } from './lib/sourcetree.mjs';
import fs from 'node:fs';
import path from 'node:path';

import { getImageDimensions } from './lib/jpeg.mjs';
import { analyzeRegion, decodePng, imageDiffRatio } from './lib/png.mjs';
import { normalizeTrace, tracesEqual } from './lib/trace.mjs';
import { checkChrome } from './lib/chrome.mjs';
import { GIF_SHOTS, SHOTS, checkFormats } from './lib/formats.mjs';
import { VIEWPORT_SHOTS, checkViewport } from './lib/viewport.mjs';

const VALID_ERROR_CODES = new Set([
  'FILE_NOT_FOUND',
  'NOT_A_PDF',
  'CORRUPT',
  'PASSWORD_REQUIRED',
  'WRONG_PASSWORD',
  'UNSUPPORTED_FORMAT',
  'UNSUPPORTED_FEATURE',
  'OUT_OF_MEMORY',
  'ENGINE_UNAVAILABLE',
  'CANCELLED',
  'INTERNAL',
]);

const TEST_PASSWORDS = ['test-open-pw', 'test-owner-pw'];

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

const BENCH_SCENARIOS = [
  'open-cold',
  'open-warm',
  'scroll-to-end-and-back',
  'pinch-zoom',
  'search-first-match',
  'memory-sweep',
  'thumbnail-first',
];

function parseArgs(argv) {
  const args = {
    evidenceDir: path.resolve('evidence'),
    manifestPath: null,
    reportPath: null,
    goldenDir: path.resolve('conformance/golden'),
    json: false,
    only: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--evidence-dir' && argv[i + 1]) args.evidenceDir = path.resolve(argv[++i]);
    else if (a === '--manifest' && argv[i + 1]) args.manifestPath = path.resolve(argv[++i]);
    else if (a === '--report' && argv[i + 1]) args.reportPath = path.resolve(argv[++i]);
    else if (a === '--golden-dir' && argv[i + 1]) args.goldenDir = path.resolve(argv[++i]);
    else if (a === '--only' && argv[i + 1]) args.only = argv[++i].split(',');
    else if (a === '--json') args.json = true;
  }
  if (!args.manifestPath) args.manifestPath = path.join(args.evidenceDir, 'MANIFEST.json');
  if (!args.reportPath) args.reportPath = path.join(args.evidenceDir, 'REPORT.md');
  return args;
}

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function makeCtx(args, manifest) {
  const verifiedFiles = new Set();

  function verifyFile(relPath) {
    const full = path.join(args.evidenceDir, relPath);
    if (!fs.existsSync(full)) {
      return { ok: false, reason: `Missing required artifact: ${relPath}` };
    }
    const normalized = relPath.replace(/\\/g, '/');
    if (!manifest || !manifest.files || !(normalized in manifest.files)) {
      return { ok: false, reason: `Artifact missing from MANIFEST.json: ${normalized}` };
    }
    const actualHash = sha256File(full);
    const expectedHash = manifest.files[normalized];
    if (actualHash !== expectedHash) {
      return {
        ok: false,
        reason: `SHA256 mismatch for ${normalized}: expected ${expectedHash.slice(0, 12)}..., got ${actualHash.slice(0, 12)}...`,
      };
    }
    verifiedFiles.add(normalized);
    return { ok: true, full };
  }

  function checkRunMeta(gateId) {
    const res = verifyFile(`${gateId}/run.json`);
    if (!res.ok) return { ok: false, status: 'FAIL', reason: res.reason };
    let meta;
    try {
      meta = readJson(res.full);
    } catch (err) {
      return { ok: false, status: 'FAIL', reason: `Invalid JSON in ${gateId}/run.json: ${err.message}` };
    }
    const required = ['command', 'cwd', 'startedAt', 'endedAt', 'exitCode', 'gitSha', 'toolVersions'];
    for (const k of required) {
      if (!(k in meta)) {
        return { ok: false, status: 'FAIL', reason: `${gateId}/run.json missing required field "${k}"` };
      }
    }
    const logRes = verifyFile(`${gateId}/output.log`);
    if (!logRes.ok) return { ok: false, status: 'FAIL', reason: logRes.reason };
    // Freshness: evidence must come from the source tree being verified, recorded from a clean tree.
    if (!meta.sourceTree) {
      return { ok: false, status: 'FAIL', reason: `${gateId}/run.json has no sourceTree: cannot tell which code this run proves` };
    }
    if (meta.sourceTree.dirty) {
      return { ok: false, status: 'FAIL', reason: `${gateId} was recorded from a dirty working tree` };
    }
    const staleIn = diffSourceTree(meta.sourceTree, sourceTree());
    if (staleIn.length > 0) {
      return { ok: false, status: 'FAIL', reason: `${gateId} evidence is stale: source changed since it was recorded (${staleIn.join(', ')})` };
    }
    if (meta.status === 'BLOCKED') {
      return {
        ok: false,
        status: 'BLOCKED',
        reason: meta.blockedReason || 'Blocked (prerequisite missing)',
        meta,
      };
    }
    return { ok: true, meta, logPath: logRes.full };
  }

  function checkCrash(gateId) {
    const res = verifyFile(`${gateId}/crash-check.json`);
    if (!res.ok) return { ok: false, reason: res.reason };
    const cc = readJson(res.full);
    if (cc.processAlive !== true) {
      return { ok: false, reason: `Process not alive after scenario (${JSON.stringify(cc)})` };
    }
    if (typeof cc.newCrashReports !== 'number' || cc.newCrashReports !== 0) {
      return { ok: false, reason: `Detected ${cc.newCrashReports} new crash report(s)` };
    }
    return { ok: true, cc };
  }

  function checkNoPasswordLeak(gateId) {
    const dir = path.join(args.evidenceDir, gateId);
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (!fs.statSync(full).isFile()) continue;
      if (/\.(png|jpg|jpeg)$/i.test(entry)) continue;
      const text = fs.readFileSync(full, 'utf8');
      for (const pw of TEST_PASSWORDS) {
        if (text.includes(pw)) {
          return { ok: false, reason: `Password secret leaked in ${gateId}/${entry}` };
        }
      }
    }
    return { ok: true };
  }

  return { verifyFile, checkRunMeta, checkCrash, checkNoPasswordLeak, args };
}

function makeOpenAssert(gateId, expectedGoldenName) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };

    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };

    const openTraceRes = ctx.verifyFile(`${gateId}/trace.json`);
    if (!openTraceRes.ok) return { status: 'FAIL', proof: 'interactive', detail: openTraceRes.reason };
    const htl = readJson(openTraceRes.full).hasTextLayerByFixture;
    if (!htl || htl['single-page.pdf'] !== true || htl['no-text.pdf'] !== false) {
      return { status: 'FAIL', proof: 'interactive', detail: `hasTextLayer must be true for single-page.pdf and false for no-text.pdf: ${JSON.stringify(htl)}` };
    }
    const shotRes = ctx.verifyFile(`${gateId}/screenshot.png`);
    if (!shotRes.ok) return { status: 'FAIL', proof: 'interactive', detail: shotRes.reason };
    const loadRes = ctx.verifyFile(`${gateId}/loading.png`);
    if (!loadRes.ok) return { status: 'FAIL', proof: 'interactive', detail: loadRes.reason };

    const shot = decodePng(fs.readFileSync(shotRes.full));
    const loading = decodePng(fs.readFileSync(loadRes.full));
    const stats = analyzeRegion(shot, { x0: 0.08, y0: 0.14, x1: 0.92, y1: 0.85 });
    if (stats.nonWhiteRatio < 0.01 || stats.stddevLuma < 5) {
      return {
        status: 'FAIL',
        proof: 'interactive',
        detail: `screenshot.png appears blank (nonWhiteRatio=${stats.nonWhiteRatio.toFixed(4)}, stddevLuma=${stats.stddevLuma.toFixed(2)})`,
      };
    }
    const diff = imageDiffRatio(loading, shot);
    if (diff < 0.02) {
      return {
        status: 'FAIL',
        proof: 'interactive',
        detail: `screenshot.png does not differ sufficiently from loading.png (diffRatio=${diff.toFixed(4)})`,
      };
    }

    const traceRes = ctx.verifyFile(`${gateId}/trace.json`);
    if (!traceRes.ok) return { status: 'FAIL', proof: 'interactive', detail: traceRes.reason };
    const traceDoc = readJson(traceRes.full);
    const events = traceDoc.events || [];
    const firstPageEvt = events.find((e) => e.type === 'onFirstPageRendered');
    if (!firstPageEvt || typeof firstPageEvt.ms !== 'number' || firstPageEvt.ms <= 0) {
      return { status: 'FAIL', proof: 'interactive', detail: `Missing or non-positive onFirstPageRendered.ms: ${JSON.stringify(firstPageEvt)}` };
    }

    const norm = normalizeTrace(events).filter((e) => e.type !== 'onScaleChange');
    const expectedPrefix = [
      { type: 'onLoad', pageCount: 1, hasTextLayer: true, hasOutline: false, isForm: false },
      { type: 'onFirstPageRendered', hasPositiveMs: true },
      { type: 'onPageChange', page: 0, pageCount: 1 },
    ];
    if (!tracesEqual(norm.slice(0, 3), expectedPrefix)) {
      return {
        status: 'FAIL',
        proof: 'interactive',
        detail: `Trace mismatch: got ${JSON.stringify(norm.slice(0, 4))}, expected ${JSON.stringify(expectedPrefix)}`,
      };
    }

    const goldenPath = path.join(ctx.args.goldenDir, expectedGoldenName);
    if (fs.existsSync(goldenPath)) {
      const golden = readJson(goldenPath);
      if (!tracesEqual(norm.slice(0, 3), golden.events)) {
        return {
          status: 'FAIL',
          proof: 'interactive',
          detail: `Golden trace mismatch (${expectedGoldenName})`,
        };
      }
    }

    // Negative control check: corrupt fixture must NOT emit onLoad.
    const negRes = ctx.verifyFile(`${gateId}/negative-control.json`);
    if (!negRes.ok) return { status: 'FAIL', proof: 'interactive', detail: negRes.reason };
    const neg = readJson(negRes.full);
    if (neg.corruptEmittedOnLoad !== false || neg.assertionFailedAsExpected !== true) {
      return { status: 'FAIL', proof: 'interactive', detail: `Negative control did not fail as expected: ${JSON.stringify(neg)}` };
    }

    return {
      status: 'PASS',
      proof: 'interactive',
      detail: `firstPageMs=${firstPageEvt.ms}ms, nonWhite=${(stats.nonWhiteRatio * 100).toFixed(1)}%, diff=${(diff * 100).toFixed(1)}%, negControl=OK`,
    };
  };
}

function makePasswordAssert(gateId) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };
    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };
    const leak = ctx.checkNoPasswordLeak(gateId);
    if (!leak.ok) return { status: 'FAIL', proof: 'interactive', detail: leak.reason };

    const traceRes = ctx.verifyFile(`${gateId}/trace.json`);
    if (!traceRes.ok) return { status: 'FAIL', proof: 'interactive', detail: traceRes.reason };
    const events = readJson(traceRes.full).events || [];
    const norm = normalizeTrace(events).filter((e) => e.type !== 'onScaleChange');

    const pwIdx = norm.findIndex((e) => e.type === 'onPasswordRequired');
    const wrongIdx = norm.findIndex((e) => e.type === 'onError' && e.code === 'WRONG_PASSWORD');
    const loadIdx = norm.findIndex((e) => e.type === 'onLoad');
    const fprIdx = norm.findIndex((e) => e.type === 'onFirstPageRendered');
    if (pwIdx !== 0) return { status: 'FAIL', proof: 'interactive', detail: `onPasswordRequired must be first event (idx=${pwIdx}): ${JSON.stringify(norm)}` };
    if (wrongIdx <= pwIdx) return { status: 'FAIL', proof: 'interactive', detail: `Missing WRONG_PASSWORD after onPasswordRequired: ${JSON.stringify(norm)}` };
    if (loadIdx <= wrongIdx) return { status: 'FAIL', proof: 'interactive', detail: `onLoad arrived before unlock succeeded (loadIdx=${loadIdx}, wrongIdx=${wrongIdx})` };
    if (fprIdx <= loadIdx) return { status: 'FAIL', proof: 'interactive', detail: `Missing onFirstPageRendered after unlock` };

    const negRes = ctx.verifyFile(`${gateId}/negative-control.json`);
    if (!negRes.ok) return { status: 'FAIL', proof: 'interactive', detail: negRes.reason };
    const neg = readJson(negRes.full);
    if (neg.assertionFailedAsExpected !== true) {
      return { status: 'FAIL', proof: 'interactive', detail: `Negative control did not fail as expected` };
    }

    return {
      status: 'PASS',
      proof: 'interactive',
      detail: `sequence=onPasswordRequired->WRONG_PASSWORD->onLoad->onFirstPageRendered, secretLeak=0, negControl=OK`,
    };
  };
}

function makeErrorsAssert(gateId) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };
    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };

    const traceRes = ctx.verifyFile(`${gateId}/trace.json`);
    if (!traceRes.ok) return { status: 'FAIL', proof: 'interactive', detail: traceRes.reason };
    const doc = readJson(traceRes.full);
    const cases = doc.cases || {};
    const expected = {
      corrupt: 'CORRUPT',
      'zero-byte': 'CORRUPT',
      'not-a-pdf': 'NOT_A_PDF',
      missing: 'FILE_NOT_FOUND',
    };
    for (const [k, expCode] of Object.entries(expected)) {
      const c = cases[k];
      if (!c) return { status: 'FAIL', proof: 'interactive', detail: `Missing error case "${k}"` };
      if (!VALID_ERROR_CODES.has(c.code)) return { status: 'FAIL', proof: 'interactive', detail: `Invalid error code "${c.code}" for ${k}` };
      if (c.code !== expCode) return { status: 'FAIL', proof: 'interactive', detail: `Case "${k}": expected ${expCode}, got ${c.code}` };
      if (c.emittedOnLoad) return { status: 'FAIL', proof: 'interactive', detail: `Case "${k}" erroneously emitted onLoad` };
    }

    const negRes = ctx.verifyFile(`${gateId}/negative-control.json`);
    if (!negRes.ok) return { status: 'FAIL', proof: 'interactive', detail: negRes.reason };
    if (readJson(negRes.full).assertionFailedAsExpected !== true) {
      return { status: 'FAIL', proof: 'interactive', detail: `Negative control failed` };
    }

    return {
      status: 'PASS',
      proof: 'interactive',
      detail: `corrupt=CORRUPT, zero-byte=CORRUPT, not-a-pdf=NOT_A_PDF, missing=FILE_NOT_FOUND, negControl=OK`,
    };
  };
}

function makeNavAssert(gateId) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };
    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };

    const traceRes = ctx.verifyFile(`${gateId}/trace.json`);
    if (!traceRes.ok) return { status: 'FAIL', proof: 'interactive', detail: traceRes.reason };
    const doc = readJson(traceRes.full);
    const events = doc.events || [];
    const gotoMatch = events.some((e) => e.type === 'onPageChange' && e.page === 2);
    if (!gotoMatch) {
      return { status: 'FAIL', proof: 'interactive', detail: `goToPage(2) did not emit onPageChange(page=2)` };
    }
    if (!Array.isArray(doc.outline) || doc.outline.length < 3) {
      return { status: 'FAIL', proof: 'interactive', detail: `getOutline() returned insufficient entries: ${JSON.stringify(doc.outline)}` };
    }
    const ch2 = doc.outline.find((n) => n.title === 'Chapter 2' && n.page === 2);
    if (!ch2 || !Array.isArray(ch2.children) || ch2.children.length === 0 || ch2.children[0].page !== 3) {
      return { status: 'FAIL', proof: 'interactive', detail: `Outline hierarchy mismatch: ${JSON.stringify(doc.outline)}` };
    }
    const co = doc.compressedOutline;
    if (!Array.isArray(co) || co.length !== 3 || co[0].title !== 'Compressed Ch 1') {
      return { status: 'FAIL', proof: 'interactive', detail: `Compressed-outline fixture (object streams) must yield 3 roots starting "Compressed Ch 1": ${JSON.stringify(co)}` };
    }
    if (!co[1].children || co[1].children[0]?.page !== 3) {
      return { status: 'FAIL', proof: 'interactive', detail: `Compressed-outline hierarchy mismatch: ${JSON.stringify(co)}` };
    }
    if (!doc.thumbnail || typeof doc.thumbnail.requestedWidth !== 'number') {
      return { status: 'FAIL', proof: 'interactive', detail: `Missing thumbnail metadata` };
    }
    const thumbFile = doc.thumbnail.file || 'thumbnail.jpg';
    const thumbRes = ctx.verifyFile(`${gateId}/${thumbFile}`);
    if (!thumbRes.ok) return { status: 'FAIL', proof: 'interactive', detail: thumbRes.reason };
    const dims = getImageDimensions(fs.readFileSync(thumbRes.full));
    if (dims.width !== doc.thumbnail.requestedWidth) {
      return {
        status: 'FAIL',
        proof: 'interactive',
        detail: `Thumbnail width mismatch: decoded ${dims.width} != requested ${doc.thumbnail.requestedWidth}`,
      };
    }

    const negRes = ctx.verifyFile(`${gateId}/negative-control.json`);
    if (!negRes.ok) return { status: 'FAIL', proof: 'interactive', detail: negRes.reason };
    if (readJson(negRes.full).assertionFailedAsExpected !== true) {
      return { status: 'FAIL', proof: 'interactive', detail: `Negative control failed` };
    }

    return {
      status: 'PASS',
      proof: 'interactive',
      detail: `goToPage(2)=OK, outline=${doc.outline.length} roots (nested=OK), thumbnail=${dims.width}x${dims.height} (${dims.format})`,
    };
  };
}

function makeViewportAssert(gateId) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };
    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };
    const files = {};
    for (const f of ['trace.json', ...VIEWPORT_SHOTS.map((n) => `${n}.png`)]) {
      const res = ctx.verifyFile(`${gateId}/${f}`);
      if (!res.ok) return { status: 'FAIL', proof: 'interactive', detail: res.reason };
      files[f] = res.full;
    }
    const reason = checkViewport((f) => files[f], readJson(files['trace.json']));
    if (reason) return { status: 'FAIL', proof: 'interactive', detail: reason };
    return { status: 'PASS', proof: 'interactive', detail: 'inset applied at open, goToPage lands below the inset and reports once, next match visible on screen' };
  };
}

function makeChromeAssert(gateId) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };
    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };
    const res = ctx.verifyFile(`${gateId}/trace.json`);
    if (!res.ok) return { status: 'FAIL', proof: 'interactive', detail: res.reason };
    const reason = checkChrome(readJson(res.full));
    if (reason) return { status: 'FAIL', proof: 'interactive', detail: reason };
    return { status: 'PASS', proof: 'interactive', detail: 'one intent per change of direction, edges reported once, goToPage silent, onTap only for single taps off links' };
  };
}

function makeFormatsAssert(gateId) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };
    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };
    const files = {};
    for (const f of ['trace.json', ...SHOTS.map((n) => `${n}.png`), ...Array.from({ length: GIF_SHOTS }, (_, i) => `moving-gif-${i}.png`)]) {
      const res = ctx.verifyFile(`${gateId}/${f}`);
      if (!res.ok) return { status: 'FAIL', proof: 'interactive', detail: res.reason };
      files[f] = res.full;
    }
    const reason = checkFormats((f) => files[f], readJson(files['trace.json']));
    if (reason) return { status: 'FAIL', proof: 'interactive', detail: reason };
    return { status: 'PASS', proof: 'interactive', detail: 'pictures, GIF, text, CSV, RTF, Word and Excel open, search and give thumbnails; unsupported and broken files report the right error' };
  };
}

function makeSearchAssert(gateId) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };
    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };

    const traceRes = ctx.verifyFile(`${gateId}/trace.json`);
    if (!traceRes.ok) return { status: 'FAIL', proof: 'interactive', detail: traceRes.reason };
    const doc = readJson(traceRes.full);

    const knownEvents = doc.knownTermEvents || [];
    const knownDone = knownEvents.filter((e) => e.type === 'onSearchResult' && e.done === true);
    if (knownDone.length !== 1 || knownDone[0].count <= 0) {
      return { status: 'FAIL', proof: 'interactive', detail: `Known term search expected 1 done event with count>0, got ${JSON.stringify(knownDone)}` };
    }

    const absentEvents = doc.absentTermEvents || [];
    const absentDone = absentEvents.filter((e) => e.type === 'onSearchResult' && e.done === true);
    if (absentDone.length !== 1 || absentDone[0].count !== 0) {
      return { status: 'FAIL', proof: 'interactive', detail: `Absent term search expected count=0 done=true, got ${JSON.stringify(absentDone)}` };
    }

    if (typeof doc.indexBeforeNext !== 'number' || typeof doc.indexAfterNext !== 'number' || doc.indexAfterNext === doc.indexBeforeNext) {
      return { status: 'FAIL', proof: 'interactive', detail: `nextMatch did not change index (${doc.indexBeforeNext} -> ${doc.indexAfterNext})` };
    }
    if (doc.eventsAfterClear !== 0) {
      return { status: 'FAIL', proof: 'interactive', detail: `Received ${doc.eventsAfterClear} search events after clearSearch()` };
    }

    const negRes = ctx.verifyFile(`${gateId}/negative-control.json`);
    if (!negRes.ok) return { status: 'FAIL', proof: 'interactive', detail: negRes.reason };
    if (readJson(negRes.full).assertionFailedAsExpected !== true) {
      return { status: 'FAIL', proof: 'interactive', detail: `Negative control failed` };
    }

    return {
      status: 'PASS',
      proof: 'interactive',
      detail: `knownCount=${knownDone[0].count}, absentCount=0, nextMatch=${doc.indexBeforeNext}->${doc.indexAfterNext}, afterClear=0`,
    };
  };
}

function makeLinksAssert(gateId) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };
    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };

    const traceRes = ctx.verifyFile(`${gateId}/trace.json`);
    if (!traceRes.ok) return { status: 'FAIL', proof: 'interactive', detail: traceRes.reason };
    const doc = readJson(traceRes.full);
    const events = doc.events || [];
    const ext = events.find((e) => e.type === 'onLinkPress' && e.url === 'https://example.com/edv-test');
    const internal = events.find((e) => e.type === 'onLinkPress' && e.page === 3);
    if (!ext || !internal) {
      return { status: 'FAIL', proof: 'interactive', detail: `Both an external-URL tap and an internal page-link tap must produce onLinkPress (external=${Boolean(ext)}, internal=${Boolean(internal)}): ${JSON.stringify(events)}` };
    }
    if (!(doc.wordEvents || []).some((e) => e.type === 'onLinkPress' && e.url === 'https://example.com/edv-test')) {
      return { status: 'FAIL', proof: 'interactive', detail: `A tap on the link in report.docx must produce onLinkPress: ${JSON.stringify(doc.wordEvents)}` };
    }
    if (doc.moduleOpenedExternal !== false) {
      return { status: 'FAIL', proof: 'interactive', detail: `Module must not open external URL itself` };
    }

    const negRes = ctx.verifyFile(`${gateId}/negative-control.json`);
    if (!negRes.ok) return { status: 'FAIL', proof: 'interactive', detail: negRes.reason };
    if (readJson(negRes.full).assertionFailedAsExpected !== true) {
      return { status: 'FAIL', proof: 'interactive', detail: `Negative control failed` };
    }

    return {
      status: 'PASS',
      proof: 'interactive',
      detail: `external=${Boolean(ext)}, internalPage3=${Boolean(internal)}, wordLink=true, moduleOpenedExternal=false`,
    };
  };
}

function makeLifecycleAssert(gateId) {
  return (ctx) => {
    const rm = ctx.checkRunMeta(gateId);
    if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
    if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'interactive', detail: `exitCode=${rm.meta.exitCode}` };
    const cc = ctx.checkCrash(gateId);
    if (!cc.ok) return { status: 'FAIL', proof: 'interactive', detail: cc.reason };

    const traceRes = ctx.verifyFile(`${gateId}/trace.json`);
    if (!traceRes.ok) return { status: 'FAIL', proof: 'interactive', detail: traceRes.reason };
    const doc = readJson(traceRes.full);
    if (doc.unmountDuringLoadOk !== true) return { status: 'FAIL', proof: 'interactive', detail: `unmountDuringLoadOk !== true` };
    if (doc.unmountDuringSearchOk !== true) return { status: 'FAIL', proof: 'interactive', detail: `unmountDuringSearchOk !== true` };
    if (doc.raceSecondDocPageCount !== 50) {
      return { status: 'FAIL', proof: 'interactive', detail: `Race open expected second doc (50 pages), got ${doc.raceSecondDocPageCount}` };
    }
    if (doc.staleEventsLeaked !== 0) {
      return { status: 'FAIL', proof: 'interactive', detail: `Stale events leaked from cancelled first open: ${doc.staleEventsLeaked}` };
    }

    if (!doc.pagesAfterReattach?.includes(7)) {
      return { status: 'FAIL', proof: 'interactive', detail: `Viewer is dead after leaving and re-entering the window: pages=${JSON.stringify(doc.pagesAfterReattach)}` };
    }
    if (JSON.stringify(doc.modalOpens) !== JSON.stringify(['first-page', 'first-page', 'first-page'])) {
      return { status: 'FAIL', proof: 'interactive', detail: `Expected 3 modal opens to show a page, got ${JSON.stringify(doc.modalOpens)}` };
    }

    const negRes = ctx.verifyFile(`${gateId}/negative-control.json`);
    if (!negRes.ok) return { status: 'FAIL', proof: 'interactive', detail: negRes.reason };
    if (readJson(negRes.full).assertionFailedAsExpected !== true) {
      return { status: 'FAIL', proof: 'interactive', detail: `Negative control failed` };
    }

    return {
      status: 'PASS',
      proof: 'interactive',
      detail: `unmountLoad=OK, unmountSearch=OK, raceSecondDoc=50p, staleLeaked=0, reattach=OK, modalOpens=3`,
    };
  };
}

const GATES = [
  {
    id: 'G-TS',
    req: 'API, unit tests',
    shipped: true,
    assert(ctx) {
      const rm = ctx.checkRunMeta('G-TS');
      if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
      if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'declared', detail: `exitCode=${rm.meta.exitCode}` };
      const resFile = ctx.verifyFile('G-TS/result.json');
      if (!resFile.ok) return { status: 'FAIL', proof: 'declared', detail: resFile.reason };
      const r = readJson(resFile.full);
      if (r.typecheckExitCode !== 0 || r.lintExitCode !== 0 || r.jestExitCode !== 0) {
        return { status: 'FAIL', proof: 'declared', detail: `Non-zero sub-check: ${JSON.stringify(r)}` };
      }
      if (!r.numPassedTests || r.numFailedTests !== 0) {
        return { status: 'FAIL', proof: 'declared', detail: `Invalid test counts: ${JSON.stringify(r)}` };
      }
      return { status: 'PASS', proof: 'declared', detail: `tsc=0, lint=0, jest=${r.numPassedTests}/${r.numTotalTests}` };
    },
  },
  {
    id: 'G-BUILD-IOS',
    req: 'R12',
    shipped: true,
    assert(ctx) {
      const rm = ctx.checkRunMeta('G-BUILD-IOS');
      if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
      if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'declared', detail: `exitCode=${rm.meta.exitCode}` };
      const log = fs.readFileSync(rm.logPath, 'utf8');
      if (!log.includes('BUILD SUCCEEDED')) {
        return { status: 'FAIL', proof: 'declared', detail: 'output.log does not contain BUILD SUCCEEDED' };
      }
      return { status: 'PASS', proof: 'declared', detail: 'xcodebuild simulator BUILD SUCCEEDED' };
    },
  },
  {
    id: 'G-BUILD-ANDROID',
    req: 'R12',
    shipped: true,
    assert(ctx) {
      const rm = ctx.checkRunMeta('G-BUILD-ANDROID');
      if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
      if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'declared', detail: `exitCode=${rm.meta.exitCode}` };
      const log = fs.readFileSync(rm.logPath, 'utf8');
      if (!log.includes('BUILD SUCCESSFUL')) {
        return { status: 'FAIL', proof: 'declared', detail: 'output.log does not contain BUILD SUCCESSFUL' };
      }
      return { status: 'PASS', proof: 'declared', detail: './gradlew assembleDebug BUILD SUCCESSFUL' };
    },
  },
  { id: 'G-IOS-OPEN', req: 'R1, A1.2, A1.3', shipped: true, assert: makeOpenAssert('G-IOS-OPEN', 'open.json') },
  { id: 'G-ANDROID-OPEN', req: 'R1, A1.2, A1.3', shipped: true, assert: makeOpenAssert('G-ANDROID-OPEN', 'open.json') },
  { id: 'G-IOS-PASSWORD', req: 'R3', shipped: true, assert: makePasswordAssert('G-IOS-PASSWORD') },
  { id: 'G-ANDROID-PASSWORD', req: 'R3', shipped: true, assert: makePasswordAssert('G-ANDROID-PASSWORD') },
  { id: 'G-IOS-ERRORS', req: 'R9', shipped: true, assert: makeErrorsAssert('G-IOS-ERRORS') },
  { id: 'G-ANDROID-ERRORS', req: 'R9', shipped: true, assert: makeErrorsAssert('G-ANDROID-ERRORS') },
  { id: 'G-IOS-NAV', req: 'R2', shipped: true, assert: makeNavAssert('G-IOS-NAV') },
  { id: 'G-ANDROID-NAV', req: 'R2', shipped: true, assert: makeNavAssert('G-ANDROID-NAV') },
  { id: 'G-IOS-SEARCH', req: 'R4', shipped: true, assert: makeSearchAssert('G-IOS-SEARCH') },
  { id: 'G-ANDROID-SEARCH', req: 'R4', shipped: true, assert: makeSearchAssert('G-ANDROID-SEARCH') },
  { id: 'G-IOS-VIEWPORT', req: 'R2, R4', shipped: true, assert: makeViewportAssert('G-IOS-VIEWPORT') },
  { id: 'G-ANDROID-VIEWPORT', req: 'R2, R4', shipped: true, assert: makeViewportAssert('G-ANDROID-VIEWPORT') },
  { id: 'G-IOS-CHROME', req: 'R2', shipped: true, assert: makeChromeAssert('G-IOS-CHROME') },
  { id: 'G-ANDROID-CHROME', req: 'R2', shipped: true, assert: makeChromeAssert('G-ANDROID-CHROME') },
  { id: 'G-IOS-FORMATS', req: 'R1', shipped: true, assert: makeFormatsAssert('G-IOS-FORMATS') },
  { id: 'G-ANDROID-FORMATS', req: 'R1', shipped: true, assert: makeFormatsAssert('G-ANDROID-FORMATS') },
  { id: 'G-IOS-LINKS', req: 'R4', shipped: true, assert: makeLinksAssert('G-IOS-LINKS') },
  { id: 'G-ANDROID-LINKS', req: 'R4', shipped: true, assert: makeLinksAssert('G-ANDROID-LINKS') },
  { id: 'G-IOS-LIFECYCLE', req: 'A9.5, A1.5', shipped: true, assert: makeLifecycleAssert('G-IOS-LIFECYCLE') },
  { id: 'G-ANDROID-LIFECYCLE', req: 'A9.5, A1.5', shipped: true, assert: makeLifecycleAssert('G-ANDROID-LIFECYCLE') },
  {
    id: 'G-PARITY-TRACE',
    req: 'principle 1',
    shipped: true,
    assert(ctx) {
      const rm = ctx.checkRunMeta('G-PARITY-TRACE');
      if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
      for (const dep of ['G-IOS-OPEN', 'G-ANDROID-OPEN', 'G-IOS-PASSWORD', 'G-ANDROID-PASSWORD']) {
        const d = ctx.checkRunMeta(dep);
        if (!d.ok) return { status: 'FAIL', proof: 'none', detail: `parity depends on ${dep}: ${d.reason}` };
      }
      const iosRes = ctx.verifyFile('G-IOS-OPEN/trace.json');
      const andRes = ctx.verifyFile('G-ANDROID-OPEN/trace.json');
      if (!iosRes.ok || !andRes.ok) {
        return { status: 'FAIL', proof: 'interactive', detail: `Missing platform trace: ios=${iosRes.ok}, android=${andRes.ok}` };
      }
      const iosOpen = normalizeTrace(readJson(iosRes.full).events || []).filter((e) => e.type !== 'onScaleChange');
      const andOpen = normalizeTrace(readJson(andRes.full).events || []).filter((e) => e.type !== 'onScaleChange');
      if (!tracesEqual(iosOpen, andOpen)) {
        return {
          status: 'FAIL',
          proof: 'interactive',
          detail: `OPEN trace mismatch: iOS=${JSON.stringify(iosOpen)} vs Android=${JSON.stringify(andOpen)}`,
        };
      }
      // Compare password & errors traces too
      const iosPwRes = ctx.verifyFile('G-IOS-PASSWORD/trace.json');
      const andPwRes = ctx.verifyFile('G-ANDROID-PASSWORD/trace.json');
      if (!iosPwRes.ok || !andPwRes.ok) {
        return { status: 'FAIL', proof: 'interactive', detail: `Missing password traces` };
      }
      const iosPw = normalizeTrace(readJson(iosPwRes.full).events || []).filter((e) => e.type !== 'onScaleChange');
      const andPw = normalizeTrace(readJson(andPwRes.full).events || []).filter((e) => e.type !== 'onScaleChange');
      if (!tracesEqual(iosPw, andPw)) {
        return {
          status: 'FAIL',
          proof: 'interactive',
          detail: `PASSWORD trace mismatch: iOS=${JSON.stringify(iosPw)} vs Android=${JSON.stringify(andPw)}`,
        };
      }
      // Everything below is derived from each gate's own trace.json (hashed, fresh), never from agent-written summaries.
      const load = (g, f) => {
        const r = ctx.verifyFile(`${g}/${f}`);
        return r.ok ? { ok: true, full: r.full, doc: f.endsWith('.json') ? readJson(r.full) : null } : { ok: false, reason: r.reason };
      };
      for (const dep of ['G-IOS-ERRORS', 'G-ANDROID-ERRORS', 'G-IOS-SEARCH', 'G-ANDROID-SEARCH', 'G-IOS-NAV', 'G-ANDROID-NAV']) {
        const d = ctx.checkRunMeta(dep);
        if (!d.ok) return { status: 'FAIL', proof: 'none', detail: `parity depends on ${dep}: ${d.reason}` };
      }
      const pairs = {};
      for (const [kind, gate] of [['errors', 'ERRORS'], ['search', 'SEARCH'], ['nav', 'NAV'], ['open', 'OPEN']]) {
        const i = load(`G-IOS-${gate}`, 'trace.json');
        const a = load(`G-ANDROID-${gate}`, 'trace.json');
        if (!i.ok || !a.ok) return { status: 'FAIL', proof: 'interactive', detail: `Missing ${kind} trace for parity: ${i.reason || a.reason}` };
        pairs[kind] = [i.doc, a.doc];
      }
      const errCodes = (d) => Object.fromEntries(Object.entries(d.cases || {}).map(([k, v]) => [k, v.code]));
      const searchSummary = (d) => ({
        known: (d.knownTermEvents || []).filter((e) => e.done === true).map((e) => e.count),
        absent: (d.absentTermEvents || []).filter((e) => e.done === true).map((e) => e.count),
        step: d.indexAfterNext - d.indexBeforeNext,
        afterClear: d.eventsAfterClear,
      });
      const thumbDims = (g, d) => {
        const r = load(g, d.thumbnail.file || 'thumbnail.jpg');
        return r.ok ? getImageDimensions(fs.readFileSync(r.full)) : null;
      };
      const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
      const stable = (o) => JSON.stringify(canon(o));
      const mismatches = [];
      if (stable(errCodes(pairs.errors[0])) !== stable(errCodes(pairs.errors[1]))) mismatches.push('error codes');
      if (stable(searchSummary(pairs.search[0])) !== stable(searchSummary(pairs.search[1]))) mismatches.push('search results');
      if (stable(pairs.nav[0].outline) !== stable(pairs.nav[1].outline)) mismatches.push('outline');
      if (stable(pairs.nav[0].compressedOutline) !== stable(pairs.nav[1].compressedOutline)) mismatches.push('compressed outline');
      const ti = thumbDims('G-IOS-NAV', pairs.nav[0]);
      const ta = thumbDims('G-ANDROID-NAV', pairs.nav[1]);
      if (!ti || !ta || ti.width !== ta.width || Math.abs(ti.height - ta.height) > 1) mismatches.push('thumbnail dimensions');
      if (stable(pairs.open[0].hasTextLayerByFixture) !== stable(pairs.open[1].hasTextLayerByFixture)) mismatches.push('hasTextLayer');
      if (mismatches.length > 0) {
        return { status: 'FAIL', proof: 'interactive', detail: `Cross-platform mismatch in: ${mismatches.join(', ')}` };
      }
      return { status: 'PASS', proof: 'interactive', detail: `open(${iosOpen.length} evts), password(${iosPw.length} evts), error codes, search results, outlines (plain and compressed), thumbnail size and text-layer flags equal across iOS and Android` };
    },
  },
  {
    id: 'G-S1A',
    req: 'Q1',
    shipped: true,
    assert(ctx) {
      const rm = ctx.checkRunMeta('G-S1A');
      if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
      const res = ctx.verifyFile('G-S1A/s1a-checklist.json');
      if (!res.ok) return { status: 'FAIL', proof: 'declared', detail: res.reason };
      const doc = readJson(res.full);
      const rows = doc.items || [];
      const rowMap = new Map(rows.map((r) => [r.id, r]));
      for (const id of S1A_ITEMS) {
        const row = rowMap.get(id);
        if (!row) return { status: 'FAIL', proof: 'declared', detail: `Missing S1a checklist item: ${id}` };
        if (!['PASS', 'FAIL', 'BLOCKED'].includes(row.status)) {
          return { status: 'FAIL', proof: 'declared', detail: `Invalid S1a status for ${id}: ${row.status}` };
        }
        const ep = String(row.evidencePath || '');
        if (row.status !== 'BLOCKED') {
          const m = /^evidence\/(G-[A-Z0-9-]+)\/(.+)$/.exec(ep);
          if (!m) {
            return { status: 'FAIL', proof: 'declared', detail: `S1a item ${id} cites "${ep}": a ${row.status} needs a recorded runtime artifact under evidence/<gate>/, not a source file or a claim` };
          }
          const art = ctx.verifyFile(`${m[1]}/${m[2]}`);
          if (!art.ok) return { status: 'FAIL', proof: 'declared', detail: `S1a item ${id}: ${art.reason}` };
          if (m[1] !== 'G-S1A') {
            const dep = ctx.checkRunMeta(m[1]);
            if (!dep.ok) return { status: 'FAIL', proof: 'declared', detail: `S1a item ${id} depends on ${m[1]}: ${dep.reason}` };
          }
        } else if (!row.blockedReason || String(row.blockedReason).trim().length < 5) {
          return { status: 'FAIL', proof: 'declared', detail: `BLOCKED S1a item ${id} needs a blockedReason` };
        }
        if (row.status === 'FAIL' && (!row.contingency || row.contingency.trim().length < 5)) {
          return { status: 'FAIL', proof: 'declared', detail: `FAIL item ${id} missing contingency reference` };
        }
      }
      const counts = { PASS: 0, FAIL: 0, BLOCKED: 0 };
      for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
      return { status: 'PASS', proof: 'interactive', detail: `${rows.length} items verified (PASS=${counts.PASS}, FAIL=${counts.FAIL}, BLOCKED=${counts.BLOCKED})` };
    },
  },
  {
    id: 'G-BENCH-SMOKE',
    req: 'R11',
    shipped: true,
    assert(ctx) {
      const rm = ctx.checkRunMeta('G-BENCH-SMOKE');
      if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
      const requiredFields = ['schemaVersion', 'environment', 'platform', 'device', 'osVersion', 'buildType', 'recordedAt', 'scenarios'];
      const summaries = [];
      for (const plat of ['ios', 'android']) {
        const res = ctx.verifyFile(`G-BENCH-SMOKE/bench-${plat}.json`);
        if (!res.ok) return { status: 'FAIL', proof: 'interactive', detail: res.reason };
        const b = readJson(res.full);
        for (const f of requiredFields) {
          if (!(f in b)) return { status: 'FAIL', proof: 'interactive', detail: `bench-${plat}.json missing "${f}"` };
        }
        if (b.environment !== 'emulated') {
          return { status: 'FAIL', proof: 'interactive', detail: `bench-${plat}.json must be labeled environment="emulated" (got ${b.environment})` };
        }
        const seen = new Set((b.scenarios || []).map((s) => s.name));
        for (const sc of BENCH_SCENARIOS) {
          if (!seen.has(sc)) return { status: 'FAIL', proof: 'interactive', detail: `bench-${plat}.json missing scenario "${sc}"` };
        }
        for (const s of b.scenarios) {
          if (typeof s.samples !== 'object' || !Array.isArray(s.samples) || s.samples.length === 0) {
            return { status: 'FAIL', proof: 'interactive', detail: `bench-${plat}.json scenario "${s.name}" has no samples` };
          }
          if (typeof s.p50 !== 'number' || typeof s.p90 !== 'number') {
            return { status: 'FAIL', proof: 'interactive', detail: `bench-${plat}.json scenario "${s.name}" missing numeric p50/p90` };
          }
        }
        summaries.push(`${plat}=${b.scenarios.length} scenarios`);
      }
      return { status: 'PASS', proof: 'interactive', detail: `emulated schema-valid: ${summaries.join(', ')}` };
    },
  },
  {
    id: 'G-SELFTEST',
    req: 'verification',
    shipped: true,
    assert(ctx) {
      const rm = ctx.checkRunMeta('G-SELFTEST');
      if (!rm.ok) return { status: rm.status, proof: 'none', detail: rm.reason };
      if (rm.meta.exitCode !== 0) return { status: 'FAIL', proof: 'declared', detail: `exitCode=${rm.meta.exitCode}` };
      const res = ctx.verifyFile('G-SELFTEST/selftest-result.json');
      if (!res.ok) return { status: 'FAIL', proof: 'declared', detail: res.reason };
      const r = readJson(res.full);
      if (!Array.isArray(r.cases) || r.cases.length < 6) {
        return { status: 'FAIL', proof: 'declared', detail: `Too few selftest cases: ${r.cases?.length}` };
      }
      const failed = r.cases.filter((c) => !c.passed);
      if (failed.length > 0) {
        return { status: 'FAIL', proof: 'declared', detail: `Selftest cases failed: ${failed.map((c) => c.name).join(', ')}` };
      }
      return { status: 'PASS', proof: 'declared', detail: `${r.cases.length}/${r.cases.length} tamper cases rejected` };
    },
  },
  // Non-automated / physical-device gates explicitly reported as NOT_RUN per rule 5.
  {
    id: 'G-DEVICE-IOS',
    req: 'R11, A11.*',
    shipped: false,
    assert: () => ({ status: 'NOT_RUN', proof: 'none', detail: 'No physical iPhone attached in this run; simulator max proof is interactive.' }),
  },
  {
    id: 'G-DEVICE-ANDROID',
    req: 'R11, A11.*',
    shipped: false,
    assert: () => ({ status: 'NOT_RUN', proof: 'none', detail: 'No physical Android device attached in this run; emulator max proof is interactive.' }),
  },
  {
    id: 'G-A11Y-SCREENREADER',
    req: 'R10, A10.1',
    shipped: false,
    assert: () => ({ status: 'NOT_RUN', proof: 'none', detail: 'VoiceOver/TalkBack speech and focus order cannot be asserted reliably in headless simulator/emulator runs.' }),
  },
  {
    id: 'G-SELECTION-COPY',
    req: 'R4, A4.3',
    shipped: false,
    assert: () => ({ status: 'NOT_RUN', proof: 'none', detail: 'Long-press selection handle drag and system copy menu require manual or physical-device interaction; labels/API are wired.' }),
  },
];

function evaluateAll(args) {
  let manifest = null;
  if (fs.existsSync(args.manifestPath)) {
    try {
      manifest = readJson(args.manifestPath);
    } catch (err) {
      manifest = { __error: err.message };
    }
  }
  const ctx = makeCtx(args, manifest);
  const selected = args.only ? GATES.filter((g) => args.only.includes(g.id)) : GATES;
  const results = [];

  for (const gate of selected) {
    const gateDir = path.join(args.evidenceDir, gate.id);
    if (!fs.existsSync(gateDir) && gate.shipped) {
      results.push({
        id: gate.id,
        req: gate.req,
        shipped: gate.shipped,
        status: 'NOT_RUN',
        proof: 'none',
        detail: `No evidence directory: evidence/${gate.id}/`,
      });
      continue;
    }
    try {
      const outcome = gate.assert(ctx);
      results.push({
        id: gate.id,
        req: gate.req,
        shipped: gate.shipped,
        ...outcome,
      });
    } catch (err) {
      results.push({
        id: gate.id,
        req: gate.req,
        shipped: gate.shipped,
        status: 'FAIL',
        proof: 'none',
        detail: `Assertion error: ${err.message}`,
      });
    }
  }

  return { results, manifestPresent: Boolean(manifest && !manifest.__error), manifestError: manifest?.__error || null };
}

function renderReport(results, manifestPresent, manifestError) {
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_RUN: 0 };
  const shippedCounts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_RUN: 0 };
  for (const r of results) {
    counts[r.status] = (counts[r.status] || 0) + 1;
    if (r.shipped) shippedCounts[r.status] = (shippedCounts[r.status] || 0) + 1;
  }

  const lines = [
    '# Verification Report',
    '',
    `Generated by \`scripts/verify.mjs\` on ${new Date().toISOString()}.`,
    '',
    `Manifest status: ${manifestPresent ? 'present' : `missing${manifestError ? ` (${manifestError})` : ''}`}.`,
    '',
    `Shipped-phase gates: **${shippedCounts.PASS} PASS**, ${shippedCounts.FAIL} FAIL, ${shippedCounts.BLOCKED} BLOCKED, ${shippedCounts.NOT_RUN} NOT_RUN.`,
    `All gates (including device/manual): ${counts.PASS} PASS, ${counts.FAIL} FAIL, ${counts.BLOCKED} BLOCKED, ${counts.NOT_RUN} NOT_RUN.`,
    '',
    '| Gate | Req | Shipped | Status | Proof | Detail |',
    '|---|---|---|---|---|---|',
  ];
  for (const r of results) {
    lines.push(`| ${r.id} | ${r.req} | ${r.shipped ? 'yes' : 'no'} | **${r.status}** | ${r.proof} | ${r.detail.replace(/\|/g, '\\|')} |`);
  }
  lines.push('');
  return lines.join('\n');
}

const args = parseArgs(process.argv);
const { results, manifestPresent, manifestError } = evaluateAll(args);
const report = renderReport(results, manifestPresent, manifestError);
fs.mkdirSync(path.dirname(args.reportPath), { recursive: true });
fs.writeFileSync(args.reportPath, report);

if (args.json) {
  console.log(JSON.stringify({ results, manifestPresent, manifestError }, null, 2));
} else {
  for (const r of results) {
    console.log(`${r.status.padEnd(7)} ${r.id.padEnd(20)} [${r.proof}] ${r.detail}`);
  }
  console.log(`\nReport written to ${args.reportPath}`);
}

const nonPassShipped = results.filter((r) => r.shipped && r.status !== 'PASS');
process.exit(nonPassShipped.length === 0 ? 0 : 1);
