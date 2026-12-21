import fs from 'node:fs';
import path from 'node:path';

import { writeRunMeta } from './lib/run-meta.mjs';
import { normalizeTrace, tracesEqual } from './lib/trace.mjs';

const ROOT = process.cwd();
const DIR = path.join(ROOT, 'evidence/G-PARITY-TRACE');
fs.mkdirSync(DIR, { recursive: true });
const startedAt = new Date().toISOString();

function readJson(rel) {
  const full = path.join(ROOT, 'evidence', rel);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

const checks = {};
const log = [];

// 1. Open trace
const iosOpenDoc = readJson('G-IOS-OPEN/trace.json');
const andOpenDoc = readJson('G-ANDROID-OPEN/trace.json');
if (iosOpenDoc && andOpenDoc) {
  const iosOpen = normalizeTrace(iosOpenDoc.events || []).filter((e) => e.type !== 'onScaleChange');
  const andOpen = normalizeTrace(andOpenDoc.events || []).filter((e) => e.type !== 'onScaleChange');
  const ok = tracesEqual(iosOpen, andOpen);
  checks.openTrace = { ok, iosCount: iosOpen.length, androidCount: andOpen.length };
  checks.textLayer = {
    ok: JSON.stringify(iosOpenDoc.hasTextLayerByFixture ?? null) === JSON.stringify(andOpenDoc.hasTextLayerByFixture ?? null),
    ios: iosOpenDoc.hasTextLayerByFixture ?? null,
    android: andOpenDoc.hasTextLayerByFixture ?? null,
  };
  log.push(`openTrace: ${ok ? 'EQUAL' : 'DIFF'} (${iosOpen.length} vs ${andOpen.length})`);
  log.push(`textLayer: ${checks.textLayer.ok ? 'EQUAL' : 'DIFF'} ios=${JSON.stringify(checks.textLayer.ios)} android=${JSON.stringify(checks.textLayer.android)}`);
} else {
  checks.openTrace = { ok: false, reason: 'missing trace' };
  log.push('openTrace: MISSING');
}

// 2. Password trace
const iosPwDoc = readJson('G-IOS-PASSWORD/trace.json');
const andPwDoc = readJson('G-ANDROID-PASSWORD/trace.json');
if (iosPwDoc && andPwDoc) {
  const iosPw = normalizeTrace(iosPwDoc.events || []).filter((e) => e.type !== 'onScaleChange');
  const andPw = normalizeTrace(andPwDoc.events || []).filter((e) => e.type !== 'onScaleChange');
  const ok = tracesEqual(iosPw, andPw);
  checks.passwordTrace = { ok, iosCount: iosPw.length, androidCount: andPw.length };
  log.push(`passwordTrace: ${ok ? 'EQUAL' : 'DIFF'} (${iosPw.length} vs ${andPw.length})`);
} else {
  checks.passwordTrace = { ok: false, reason: 'missing trace' };
  log.push('passwordTrace: MISSING');
}

// 3. Normalized summary comparisons (errors, search, navigation)
for (const [name, iosRel, andRel] of [
  ['errorsSummary', 'G-IOS-ERRORS/summary.json', 'G-ANDROID-ERRORS/summary.json'],
  ['searchSummary', 'G-IOS-SEARCH/summary.json', 'G-ANDROID-SEARCH/summary.json'],
  ['navSummary', 'G-IOS-NAV/summary.json', 'G-ANDROID-NAV/summary.json'],
]) {
  const iosS = readJson(iosRel);
  const andS = readJson(andRel);
  if (!iosS || !andS) {
    checks[name] = { ok: false, reason: 'missing summary.json' };
    log.push(`${name}: MISSING`);
  } else {
    const ok = JSON.stringify(iosS) === JSON.stringify(andS);
    checks[name] = { ok, ios: iosS, android: andS };
    log.push(`${name}: ${ok ? 'EQUAL' : 'DIFF'} ios=${JSON.stringify(iosS)} android=${JSON.stringify(andS)}`);
  }
}

fs.writeFileSync(path.join(DIR, 'parity-summary.json'), JSON.stringify(checks, null, 2) + '\n');
fs.writeFileSync(path.join(DIR, 'output.log'), log.join('\n') + '\n');

const allOk = Object.values(checks).every((c) => c.ok === true);
const exitCode = checks.openTrace?.ok && checks.passwordTrace?.ok ? 0 : 1;
writeRunMeta('G-PARITY-TRACE', {
  command: 'node scripts/run-parity.mjs',
  cwd: ROOT,
  startedAt,
  exitCode,
}, ROOT);

console.log(`G-PARITY-TRACE exit=${exitCode} allSummariesEqual=${allOk}`);
process.exit(exitCode);
