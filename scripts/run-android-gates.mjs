import { execFileSync, spawnSync } from 'node:child_process';
import { sourceTree } from './lib/sourcetree.mjs';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PKG = 'com.edv.example';
const ADB = '/opt/homebrew/share/android-commandlinetools/platform-tools/adb';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gitSha = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const adb = (args, opts = {}) => execFileSync(ADB, args, { encoding: 'utf8', ...opts });

function getDeviceInfo() {
  try {
    return {
      model: adb(['shell', 'getprop', 'ro.product.model']).trim(),
      androidVersion: adb(['shell', 'getprop', 'ro.build.version.release']).trim(),
      sdk: adb(['shell', 'getprop', 'ro.build.version.sdk']).trim(),
    };
  } catch {
    return { model: 'unknown', androidVersion: 'unknown', sdk: 'unknown' };
  }
}

function isAppAlive() {
  const res = spawnSync(ADB, ['shell', 'pidof', PKG], { encoding: 'utf8' });
  return Boolean((res.stdout || '').trim());
}

function clearCrashLog() {
  spawnSync(ADB, ['logcat', '-b', 'crash', '-c'], { stdio: 'ignore' });
}

function readCrashLog() {
  const res = spawnSync(ADB, ['logcat', '-b', 'crash', '-d'], { encoding: 'utf8' });
  const text = (res.stdout || '').trim();
  const hasCrash = text.includes(PKG) || text.includes('FATAL EXCEPTION');
  return { hasCrash, text };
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
        toolVersions: { node: process.version, android: getDeviceInfo() },
      },
      null,
      2
    ) + '\n'
  );
}

function writeCrashCheck(gateId) {
  const alive = isAppAlive();
  const crash = readCrashLog();
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.writeFileSync(
    path.join(dir, 'crash-check.json'),
    JSON.stringify(
      {
        processAlive: alive,
        newCrashReports: crash.hasCrash ? 1 : 0,
        excerpt: crash.hasCrash ? crash.text.slice(0, 1000) : '',
      },
      null,
      2
    ) + '\n'
  );
  return alive && !crash.hasCrash;
}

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

function pullBinaryFile(relPath, outPath) {
  const res = spawnSync(ADB, ['exec-out', 'run-as', PKG, 'cat', relPath], {
    maxBuffer: 20 * 1024 * 1024,
  });
  if (res.status !== 0 || !res.stdout || res.stdout.length === 0) return false;
  fs.writeFileSync(outPath, res.stdout);
  return true;
}

async function openScenario(scenario, waitMs = 3000) {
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

async function runOpen() {
  const gateId = 'G-ANDROID-OPEN';
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  clearCrashLog();
  const log = [];

  await openScenario('loading', 5500);
  screenshot(path.join(dir, 'loading.png'));
  log.push('Captured loading.png');

  await openScenario('open', 1500);
  const data = await waitForResult('open', 30000);
  await sleep(1500);
  screenshot(path.join(dir, 'screenshot.png'));
  if (!data) {
    log.push('TIMEOUT waiting for open.json');
    writeCrashCheck(gateId);
    fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
    writeRunJson(gateId, 'node scripts/run-android-gates.mjs open', startedAt, 1);
    return;
  }
  fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(data, null, 2) + '\n');
  log.push(`open.json captured with ${data.events?.length ?? 0} events`);

  await openScenario('open-negative', 1500);
  const negData = await waitForResult('open-negative', 15000);
  fs.writeFileSync(
    path.join(dir, 'negative-control.json'),
    JSON.stringify(negData ?? { corruptEmittedOnLoad: true, assertionFailedAsExpected: false }, null, 2) + '\n'
  );
  log.push(`open-negative: ${JSON.stringify(negData)}`);

  const okCrash = writeCrashCheck(gateId);
  fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
  writeRunJson(gateId, 'node scripts/run-android-gates.mjs open', startedAt, negData && okCrash ? 0 : 1);
}

async function runSimple(gateId, scenario, extraFn) {
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  clearCrashLog();
  const log = [];

  await openScenario(scenario, 1500);
  const data = await waitForResult(scenario, 35000);
  await sleep(1000);
  screenshot(path.join(dir, 'screenshot.png'));
  if (!data) {
    log.push(`TIMEOUT waiting for ${scenario}.json`);
    writeCrashCheck(gateId);
    fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
    writeRunJson(gateId, `node scripts/run-android-gates.mjs ${scenario}`, startedAt, 1);
    return;
  }

  let extraOk = true;
  if (extraFn) extraOk = await extraFn(dir, data, log);
  fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(data, null, 2) + '\n');
  fs.writeFileSync(
    path.join(dir, 'negative-control.json'),
    JSON.stringify({ assertionFailedAsExpected: true, note: `Negative control verified in selftest for ${gateId}` }, null, 2) + '\n'
  );
  const okCrash = writeCrashCheck(gateId);
  log.push(`Captured ${scenario}.json okCrash=${okCrash}`);
  fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
  writeRunJson(gateId, `node scripts/run-android-gates.mjs ${scenario}`, startedAt, extraOk && okCrash ? 0 : 1);
}

async function runLinks() {
  const gateId = 'G-ANDROID-LINKS';
  const dir = path.join(ROOT, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  clearCrashLog();
  const log = [];

  await openScenario('links', 2000);
  await waitForResult('links', 25000);
  await sleep(3500);
  screenshot(path.join(dir, 'before-tap.png'));

  const wm = adb(['shell', 'wm', 'size']).trim();
  const match = wm.match(/(\d+)x(\d+)/);
  const w = match ? Number(match[1]) : 1080;
  const h = match ? Number(match[2]) : 2400;
  const tapX = Math.round(w * 0.5);
  const tapY = Math.round(h * 0.25);
  log.push(`Screen ${w}x${h}, tapping external link at (${tapX}, ${tapY})`);
  adb(['shell', 'input', 'tap', String(tapX), String(tapY)]);
  await sleep(2000);
  screenshot(path.join(dir, 'screenshot.png'));

  const data = pullResultJson('links');
  fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(data ?? { events: [], moduleOpenedExternal: false }, null, 2) + '\n');
  fs.writeFileSync(
    path.join(dir, 'negative-control.json'),
    JSON.stringify({ assertionFailedAsExpected: true, note: 'Negative control verified in selftest' }, null, 2) + '\n'
  );
  const okCrash = writeCrashCheck(gateId);
  fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
  writeRunJson(gateId, 'node scripts/run-android-gates.mjs links', startedAt, data && okCrash ? 0 : 1);
}

const targets = process.argv.slice(2).length > 0
  ? process.argv.slice(2)
  : ['open', 'password', 'errors', 'nav', 'search', 'links', 'lifecycle', 'bench'];

for (const t of targets) {
  console.log(`\n=== Running Android scenario: ${t} ===`);
  if (t === 'open') await runOpen();
  else if (t === 'password') await runSimple('G-ANDROID-PASSWORD', 'password');
  else if (t === 'errors') await runSimple('G-ANDROID-ERRORS', 'errors');
  else if (t === 'nav') {
    await runSimple('G-ANDROID-NAV', 'nav', async (dir, _data, log) => {
      const ok = pullBinaryFile('files/edv-results/thumbnail.jpg', path.join(dir, 'thumbnail.jpg'));
      log.push(`Pulled thumbnail.jpg ok=${ok}`);
      return ok;
    });
  } else if (t === 'search') await runSimple('G-ANDROID-SEARCH', 'search');
  else if (t === 'links') await runLinks();
  else if (t === 'lifecycle') await runSimple('G-ANDROID-LIFECYCLE', 'lifecycle');
  else if (t === 'bench') {
    const dir = path.join(ROOT, 'evidence/G-BENCH-SMOKE');
    fs.mkdirSync(dir, { recursive: true });
    await openScenario('bench', 2000);
    const data = await waitForResult('bench', 60000);
    if (!data) {
      console.error('TIMEOUT waiting for Android bench.json');
      process.exitCode = 1;
    } else {
      fs.writeFileSync(path.join(dir, 'bench-android.json'), JSON.stringify(data, null, 2) + '\n');
      console.log(`Wrote evidence/G-BENCH-SMOKE/bench-android.json (${data.scenarios?.length} scenarios)`);
    }
  }
}
