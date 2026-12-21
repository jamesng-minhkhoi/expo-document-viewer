import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { encodePng } from './lib/png.mjs';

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

function seedValidOpenAndPassword(evDir) {
  const baseRun = (exitCode = 0) => ({
    command: 'selftest',
    cwd: ROOT,
    startedAt: '2026-12-22T00:00:00Z',
    endedAt: '2026-12-22T00:00:01Z',
    exitCode,
    gitSha: '0000000',
    toolVersions: { node: process.version },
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
    seedValidOpenAndPassword(tmp);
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

// 1. Wrong hash in manifest
check('tampered-sha256-hash', 'G-IOS-OPEN', ['FAIL'], (tmp) => {
  fs.appendFileSync(path.join(tmp, 'G-IOS-OPEN/output.log'), 'tampered!\n');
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

// Optional: record G-SELFTEST evidence when --record is passed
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
  const gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const log = cases.map((c) => `${c.passed ? 'PASS' : 'FAIL'} ${c.name} actual=${c.actual} (${c.detail})`).join('\n') + '\n';
  fs.writeFileSync(path.join(outDir, 'output.log'), log);
  fs.writeFileSync(path.join(outDir, 'selftest-result.json'), JSON.stringify({ cases, passedCount, totalCount: cases.length }, null, 2) + '\n');
  fs.writeFileSync(
    path.join(outDir, 'run.json'),
    JSON.stringify(
      {
        command: 'node scripts/verify.selftest.mjs --record',
        cwd: ROOT,
        startedAt,
        endedAt: new Date().toISOString(),
        exitCode: allPassed ? 0 : 1,
        gitSha,
        toolVersions: { node: process.version },
      },
      null,
      2
    ) + '\n'
  );
}

process.exit(allPassed ? 0 : 1);
