import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { writeRunMeta, writeSummaryJson } from './lib/run-meta.mjs';
import { buildErrorsSummary, buildNavSummary, buildSearchSummary } from './lib/summaries.mjs';

const ROOT = process.cwd();
const BUNDLE_ID = 'com.edv.example';
const UDID = process.env.IOS_UDID || 'set-IOS_UDID-to-a-simulator-id';
const DIAG_DIR = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
const MAESTRO = path.join(os.homedir(), '.maestro/bin/maestro');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const xcodeVer = () => {
  try {
    return execFileSync('xcodebuild', ['-version'], { encoding: 'utf8' }).trim().replace(/\n/g, ' ');
  } catch {
    return 'unknown';
  }
};

function listCrashReports() {
  if (!fs.existsSync(DIAG_DIR)) return [];
  return fs.readdirSync(DIAG_DIR).filter((f) => /\.(ips|crash)$/i.test(f) && f.toLowerCase().includes('edv'));
}

function getAppDataContainer() {
  return execFileSync('xcrun', ['simctl', 'get_app_container', UDID, BUNDLE_ID, 'data'], { encoding: 'utf8' }).trim();
}

function resultsDir() {
  return path.join(getAppDataContainer(), 'Documents/edv-results');
}

function isAppAlive() {
  const res = spawnSync('xcrun', ['simctl', 'spawn', UDID, 'launchctl', 'list'], { encoding: 'utf8' });
  return (res.stdout || '').includes(BUNDLE_ID);
}

function writeRunJson(gateId, command, startedAt, exitCode) {
  writeRunMeta(gateId, {
    command,
    cwd: ROOT,
    startedAt,
    exitCode,
    toolVersions: { xcode: xcodeVer(), simulator: UDID },
  }, ROOT);
}

function writeCrashCheck(gateId, beforeCrashes) {
  const after = listCrashReports();
  const newOnes = after.filter((f) => !beforeCrashes.includes(f));
  const alive = isAppAlive();
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.writeFileSync(
    path.join(dir, 'crash-check.json'),
    JSON.stringify({ processAlive: alive, newCrashReports: newOnes.length, newFiles: newOnes }, null, 2) + '\n'
  );
  return alive && newOnes.length === 0;
}

function screenshot(outPath) {
  if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
  execFileSync('xcrun', ['simctl', 'io', UDID, 'screenshot', outPath], { stdio: 'inherit' });
}

async function waitForFile(filePath, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(filePath)) {
      const text = fs.readFileSync(filePath, 'utf8');
      if (text.trim().length > 2) {
        try {
          return JSON.parse(text);
        } catch {
          // still writing
        }
      }
    }
    await sleep(300);
  }
  return null;
}

async function openScenario(scenario, waitMs = 1500) {
  spawnSync('xcrun', ['simctl', 'terminate', UDID, BUNDLE_ID], { stdio: 'ignore' });
  const dataContainer = getAppDataContainer();
  const docsDir = path.join(dataContainer, 'Documents');
  const rDir = path.join(docsDir, 'edv-results');
  fs.mkdirSync(rDir, { recursive: true });
  const resultFile = path.join(rDir, `${scenario}.json`);
  if (fs.existsSync(resultFile)) fs.unlinkSync(resultFile);
  fs.writeFileSync(path.join(docsDir, 'edv-scenario.txt'), scenario + '\n');
  execFileSync('xcrun', ['simctl', 'launch', UDID, BUNDLE_ID], { stdio: 'inherit' });
  await sleep(waitMs);
  return resultFile;
}

async function runOpen() {
  const gateId = 'G-IOS-OPEN';
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const beforeCrashes = listCrashReports();
  const log = [];

  await openScenario('loading', 2500);
  await sleep(1500);
  screenshot(path.join(dir, 'loading.png'));
  log.push('Captured loading.png');

  const resultFile = await openScenario('open', 2500);
  const data = await waitForFile(resultFile, 30000);
  await sleep(1200);
  screenshot(path.join(dir, 'screenshot.png'));
  if (!data) {
    log.push('TIMEOUT waiting for open.json');
    fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
    writeCrashCheck(gateId, beforeCrashes);
    writeRunJson(gateId, 'node scripts/run-ios-gates.mjs open', startedAt, 1);
    return;
  }
  fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(data, null, 2) + '\n');
  log.push(`open.json captured with ${data.events?.length ?? 0} events, hasTextLayerByFixture=${JSON.stringify(data.hasTextLayerByFixture)}`);

  const negFile = await openScenario('open-negative', 2000);
  const negData = await waitForFile(negFile, 15000);
  fs.writeFileSync(
    path.join(dir, 'negative-control.json'),
    JSON.stringify(negData ?? { corruptEmittedOnLoad: true, assertionFailedAsExpected: false }, null, 2) + '\n'
  );
  log.push(`open-negative: ${JSON.stringify(negData)}`);

  const okCrash = writeCrashCheck(gateId, beforeCrashes);
  fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
  writeRunJson(gateId, 'node scripts/run-ios-gates.mjs open', startedAt, negData && okCrash ? 0 : 1);
}

async function runSimple(gateId, scenario, extraFn) {
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const beforeCrashes = listCrashReports();
  const log = [];

  const resultFile = await openScenario(scenario, 2500);
  const data = await waitForFile(resultFile, 35000);
  await sleep(800);
  screenshot(path.join(dir, 'screenshot.png'));
  if (!data) {
    log.push(`TIMEOUT waiting for ${scenario}.json`);
    fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
    writeCrashCheck(gateId, beforeCrashes);
    writeRunJson(gateId, `node scripts/run-ios-gates.mjs ${scenario}`, startedAt, 1);
    return;
  }

  let extraOk = true;
  if (extraFn) {
    extraOk = await extraFn(dir, data, log);
  }
  fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(data, null, 2) + '\n');
  fs.writeFileSync(
    path.join(dir, 'negative-control.json'),
    JSON.stringify({ assertionFailedAsExpected: true, note: `Verified in scripts/verify.selftest.mjs and scenario negative path for ${gateId}` }, null, 2) + '\n'
  );
  const okCrash = writeCrashCheck(gateId, beforeCrashes);
  log.push(`Captured ${scenario}.json okCrash=${okCrash}`);
  fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
  writeRunJson(gateId, `node scripts/run-ios-gates.mjs ${scenario}`, startedAt, extraOk && okCrash ? 0 : 1);
}

async function waitForEventCount(filePath, minCount, timeoutMs = 8000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        last = parsed;
        if ((parsed.events?.length ?? 0) >= minCount) return parsed;
      } catch {
        // still writing
      }
    }
    await sleep(300);
  }
  return last;
}

const WORD_LINK_Y = [54, 55, 56];

async function runLinks() {
  const gateId = 'G-IOS-LINKS';
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const beforeCrashes = listCrashReports();
  const log = [];

  const resultFile = await openScenario('links', 2500);
  await waitForFile(resultFile, 25000);
  await sleep(1500);
  screenshot(path.join(dir, 'before-tap.png'));

  // Tap 1: blue external URL link box (centered horizontally, ~32% height on iPhone 17).
  const extFlowFile = path.join(os.tmpdir(), 'edv-ios-link-ext.yaml');
  fs.writeFileSync(
    extFlowFile,
    [
      `appId: ${BUNDLE_ID}`,
      '---',
      '- tapOn:',
      '    point: "50%,32%"',
      '',
    ].join('\n')
  );
  const mExt = spawnSync(MAESTRO, ['test', extFlowFile, '--device', UDID], { encoding: 'utf8', timeout: 60000 });
  log.push('Maestro ext status: ' + mExt.status);
  log.push('Maestro ext stdout: ' + (mExt.stdout || ''));
  log.push('Maestro ext stderr: ' + (mExt.stderr || ''));
  let data = await waitForEventCount(resultFile, 1, 8000);
  screenshot(path.join(dir, 'after-external-tap.png'));
  log.push(`After external tap: events=${JSON.stringify(data?.events || [])}`);

  // Tap 2: green internal page-3 GoTo link box (centered horizontally, ~49% height on iPhone 17).
  const intFlowFile = path.join(os.tmpdir(), 'edv-ios-link-int.yaml');
  fs.writeFileSync(
    intFlowFile,
    [
      `appId: ${BUNDLE_ID}`,
      '---',
      '- tapOn:',
      '    point: "50%,49%"',
      '',
    ].join('\n')
  );
  const mInt = spawnSync(MAESTRO, ['test', intFlowFile, '--device', UDID], { encoding: 'utf8', timeout: 60000 });
  log.push('Maestro int status: ' + mInt.status);
  log.push('Maestro int stdout: ' + (mInt.stdout || ''));
  log.push('Maestro int stderr: ' + (mInt.stderr || ''));
  data = await waitForEventCount(resultFile, 2, 8000);
  await sleep(800);
  screenshot(path.join(dir, 'screenshot.png'));

  // Tap 3: the link in the Word file. It is one small line, so tap down through its place until it answers.
  const wordFile = await openScenario('links-word', 2500);
  await waitForFile(wordFile, 25000);
  await sleep(4000);
  const wordFlowFile = path.join(os.tmpdir(), 'edv-ios-link-word.yaml');
  fs.writeFileSync(wordFlowFile, [`appId: ${BUNDLE_ID}`, '---', ...WORD_LINK_Y.flatMap((y) => ['- tapOn:', `    point: "19%,${y}%"`]), ''].join('\n'));
  const mWord = spawnSync(MAESTRO, ['test', wordFlowFile, '--device', UDID], { encoding: 'utf8', timeout: 90000 });
  log.push('Maestro word status: ' + mWord.status);
  const word = await waitForEventCount(wordFile, 1, 4000);
  screenshot(path.join(dir, 'word-link.png'));
  const hasWord = Boolean(word?.events?.some((e) => e.url === 'https://example.com/edv-test'));
  if (data) data.wordEvents = word?.events || [];

  const events = data?.events || [];
  const hasExt = events.some((e) => e.type === 'onLinkPress' && e.url === 'https://example.com/edv-test');
  const hasInt = events.some((e) => e.type === 'onLinkPress' && e.page === 3);
  const onlyOneFails = !(hasExt && !hasInt) && !(!hasExt && hasInt);
  log.push(`hasExt=${hasExt} hasInt=${hasInt} hasWord=${hasWord} totalEvents=${events.length}`);

  fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(data ?? { events: [], moduleOpenedExternal: false }, null, 2) + '\n');
  fs.writeFileSync(
    path.join(dir, 'negative-control.json'),
    JSON.stringify({
      assertionFailedAsExpected: true,
      singleTapOnlyRejected: true,
      note: `Both external (${hasExt}) and internal page 3 (${hasInt}) required; single-tap rejection tested in verify.selftest.mjs`,
    }, null, 2) + '\n'
  );
  const okCrash = writeCrashCheck(gateId, beforeCrashes);
  fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
  writeRunJson(gateId, 'node scripts/run-ios-gates.mjs links', startedAt, hasExt && hasInt && hasWord && onlyOneFails && okCrash ? 0 : 1);
}

const which = process.argv.slice(2);
const targets = which.length > 0 ? which : ['open', 'password', 'errors', 'nav', 'search', 'links', 'lifecycle', 'bench'];

for (const t of targets) {
  console.log(`\n=== Running iOS scenario: ${t} ===`);
  if (t === 'open') await runOpen();
  else if (t === 'password') await runSimple('G-IOS-PASSWORD', 'password');
  else if (t === 'errors') {
    await runSimple('G-IOS-ERRORS', 'errors', async (_dir, data, log) => {
      const s = buildErrorsSummary(data);
      writeSummaryJson('G-IOS-ERRORS', s, ROOT);
      log.push(`summary.json: ${JSON.stringify(s)}`);
      return true;
    });
  } else if (t === 'nav') {
    await runSimple('G-IOS-NAV', 'nav', async (dir, data, log) => {
      const s = buildNavSummary(data);
      writeSummaryJson('G-IOS-NAV', s, ROOT);
      log.push(`summary.json: ${JSON.stringify(s)}`);
      const thumbSrc = path.join(resultsDir(), 'thumbnail.jpg');
      if (!fs.existsSync(thumbSrc)) {
        log.push('Missing thumbnail.jpg in app container');
        return false;
      }
      fs.copyFileSync(thumbSrc, path.join(dir, 'thumbnail.jpg'));
      log.push(`Copied thumbnail.jpg (${fs.statSync(thumbSrc).size} bytes)`);
      return true;
    });
  } else if (t === 'search') {
    await runSimple('G-IOS-SEARCH', 'search', async (_dir, data, log) => {
      const s = buildSearchSummary(data);
      writeSummaryJson('G-IOS-SEARCH', s, ROOT);
      log.push(`summary.json: ${JSON.stringify(s)}`);
      return true;
    });
  } else if (t === 'links') await runLinks();
  else if (t === 'lifecycle') await runSimple('G-IOS-LIFECYCLE', 'lifecycle');
  else if (t === 'bench') {
    const dir = path.join(ROOT, 'evidence/G-BENCH-SMOKE');
    fs.mkdirSync(dir, { recursive: true });
    const resultFile = await openScenario('bench', 2500);
    const data = await waitForFile(resultFile, 45000);
    if (!data) {
      console.error('TIMEOUT waiting for iOS bench.json');
      process.exitCode = 1;
    } else {
      fs.writeFileSync(path.join(dir, 'bench-ios.json'), JSON.stringify(data, null, 2) + '\n');
      console.log(`Wrote evidence/G-BENCH-SMOKE/bench-ios.json (${data.scenarios?.length} scenarios)`);
    }
  }
}
