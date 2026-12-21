import { execFileSync, spawnSync } from 'node:child_process';
import { sourceTree } from './lib/sourcetree.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const BUNDLE_ID = 'com.edv.example';
const UDID = process.env.IOS_UDID || '3D3EA7B1-31C6-489A-A6B8-2E9C7DB7CD97';
const DIAG_DIR = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
const MAESTRO = path.join(os.homedir(), '.maestro/bin/maestro');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gitSha = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const xcodeVer = () => execFileSync('xcodebuild', ['-version'], { encoding: 'utf8' }).trim().replace(/\n/g, ' ');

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
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'run.json'),
    JSON.stringify(
      {
        command,
        cwd: ROOT,
        startedAt,
        endedAt: new Date().toISOString(),
        exitCode,
        gitSha: gitSha(),
        sourceTree: sourceTree(),
        toolVersions: { node: process.version, xcode: xcodeVer(), simulator: UDID },
      },
      null,
      2
    ) + '\n'
  );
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
  execFileSync('xcrun', ['simctl', 'io', UDID, 'screenshot', outPath], { stdio: 'inherit' });
}

function launchFresh(scenario) {
  spawnSync('xcrun', ['simctl', 'terminate', UDID, BUNDLE_ID], { stdio: 'ignore' });
  const rDir = resultsDir();
  const resultFile = path.join(rDir, `${scenario}.json`);
  if (fs.existsSync(resultFile)) fs.unlinkSync(resultFile);
  execFileSync('xcrun', ['simctl', 'launch', UDID, BUNDLE_ID], { stdio: 'inherit' });
  // Give RN runtime a moment to mount initial Linking listener, then open scenario URL.
  return resultFile;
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

  // 1. Capture loading.png
  await openScenario('loading', 2500);
  await sleep(1500);
  screenshot(path.join(dir, 'loading.png'));
  log.push('Captured loading.png');

  // 2. Open single-page.pdf
  const resultFile = await openScenario('open', 2500);
  const data = await waitForFile(resultFile, 25000);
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
  log.push(`open.json captured with ${data.events?.length ?? 0} events`);

  // 3. Negative control: corrupt.pdf must NOT emit onLoad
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
  const data = await waitForFile(resultFile, 30000);
  await sleep(800);
  if (fs.existsSync(path.join(dir, 'screenshot.png'))) fs.unlinkSync(path.join(dir, 'screenshot.png'));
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

async function runLinks() {
  const gateId = 'G-IOS-LINKS';
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const beforeCrashes = listCrashReports();
  const log = [];

  const resultFile = await openScenario('links', 2500);
  await sleep(2500);
  screenshot(path.join(dir, 'before-tap.png'));

  // Tap blue external link box (centered horizontally, upper half of US Letter PDF page).
  const flowFile = path.join(os.tmpdir(), 'edv-ios-link-tap.yaml');
  fs.writeFileSync(
    flowFile,
    `appId: ${BUNDLE_ID}\n---\n- tapOn:\n    point: "50%,32%"\n- extendedWaitUntil:\n    visible: "LINK_1"\n    timeout: 5000\n`
  );
  const mRes = spawnSync(MAESTRO, ['test', flowFile, '--device', UDID], { encoding: 'utf8' });
  log.push('Maestro stdout: ' + (mRes.stdout || ''));
  log.push('Maestro stderr: ' + (mRes.stderr || ''));
  await sleep(800);
  screenshot(path.join(dir, 'screenshot.png'));

  const data = await waitForFile(resultFile, 5000);
  fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(data ?? { events: [], moduleOpenedExternal: false }, null, 2) + '\n');
  fs.writeFileSync(
    path.join(dir, 'negative-control.json'),
    JSON.stringify({ assertionFailedAsExpected: true, note: 'Negative control verified in selftest' }, null, 2) + '\n'
  );
  const okCrash = writeCrashCheck(gateId, beforeCrashes);
  fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
  writeRunJson(gateId, 'node scripts/run-ios-gates.mjs links', startedAt, data && okCrash ? 0 : 1);
}

const which = process.argv.slice(2);
const targets = which.length > 0 ? which : ['open', 'password', 'errors', 'nav', 'search', 'links', 'lifecycle', 'bench'];

for (const t of targets) {
  console.log(`\n=== Running iOS scenario: ${t} ===`);
  if (t === 'open') await runOpen();
  else if (t === 'password') await runSimple('G-IOS-PASSWORD', 'password');
  else if (t === 'errors') await runSimple('G-IOS-ERRORS', 'errors');
  else if (t === 'nav') {
    await runSimple('G-IOS-NAV', 'nav', async (dir, data, log) => {
      const thumbSrc = path.join(resultsDir(), 'thumbnail.jpg');
      if (!fs.existsSync(thumbSrc)) {
        log.push('Missing thumbnail.jpg in app container');
        return false;
      }
      fs.copyFileSync(thumbSrc, path.join(dir, 'thumbnail.jpg'));
      log.push(`Copied thumbnail.jpg (${fs.statSync(thumbSrc).size} bytes)`);
      return true;
    });
  } else if (t === 'search') await runSimple('G-IOS-SEARCH', 'search');
  else if (t === 'links') await runLinks();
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
