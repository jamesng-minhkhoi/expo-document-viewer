import { execFileSync, spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';

import { sourceTree } from './lib/sourcetree.mjs';

const ROOT = process.cwd();
const EXAMPLE_DIR = path.join(ROOT, 'example');
const ANDROID_HOME = process.env.ANDROID_HOME || '/opt/homebrew/share/android-commandlinetools';
const ADB = path.join(ANDROID_HOME, 'platform-tools/adb');
const EMULATOR = path.join(ANDROID_HOME, 'emulator/emulator');
const AVD_NAME = process.env.ANDROID_AVD || 'edv-api36';
const IOS_UDID = process.env.IOS_UDID || 'set-IOS_UDID-to-a-simulator-id';
const IOS_APP = path.join(EXAMPLE_DIR, 'DerivedData/Build/Products/Debug-iphonesimulator/EDVExample.app');
const ANDROID_APK = path.join(EXAMPLE_DIR, 'android/app/build/outputs/apk/debug/app-debug.apk');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Enforce clean working tree before running any gate.
const st = sourceTree(ROOT);
if (st.dirty) {
  console.error('ERROR: working tree is dirty in source paths. Commit all source changes before running run-all-gates.mjs.');
  process.exit(1);
}

function runNode(script, args = [], { allowFail = false } = {}) {
  console.log(`\n>>> node ${script} ${args.join(' ')}`);
  const res = spawnSync(process.execPath, [script, ...args], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (res.status !== 0 && !allowFail) {
    console.error(`Step failed (exit ${res.status}): ${script}`);
    process.exitCode = 1;
  }
  return res.status ?? 1;
}

function isMetroReady() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:8081/status', { timeout: 2000 }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(body.includes('packager-status:running')));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function startMetro() {
  if (await isMetroReady()) {
    console.log('Metro already running on port 8081.');
    return null;
  }
  console.log('Starting Metro bundler on port 8081...');
  const proc = spawn('npx', ['expo', 'start', '--port', '8081', '--clear'], {
    cwd: EXAMPLE_DIR,
    stdio: 'ignore',
    detached: true,
    env: { ...process.env, CI: '1' },
  });
  for (let i = 0; i < 60; i++) {
    if (await isMetroReady()) {
      console.log('Metro is ready.');
      return proc;
    }
    await sleep(1000);
  }
  try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* ignore */ }
  throw new Error('Timed out waiting for Metro on port 8081');
}

function stopProcessGroup(proc, name) {
  if (!proc) return;
  console.log(`Stopping ${name}...`);
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {
    try { proc.kill('SIGTERM'); } catch { /* ignore */ }
  }
}

function isAndroidBooted() {
  const res = spawnSync(ADB, ['shell', 'getprop', 'sys.boot_completed'], { encoding: 'utf8' });
  return (res.stdout || '').trim() === '1';
}

async function startEmulator() {
  if (isAndroidBooted()) {
    console.log('Android emulator already booted.');
    return false;
  }
  console.log(`Starting Android emulator AVD=${AVD_NAME}...`);
  const proc = spawn(
    EMULATOR,
    ['-avd', AVD_NAME, '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-gpu', 'swiftshader_indirect'],
    {
      stdio: 'ignore',
      detached: true,
      env: { ...process.env, ANDROID_HOME, ANDROID_SDK_ROOT: ANDROID_HOME },
    }
  );
  proc.unref();

  spawnSync(ADB, ['wait-for-device'], { timeout: 120000 });
  for (let i = 0; i < 90; i++) {
    if (isAndroidBooted()) {
      // Wait for package manager
      const pm = spawnSync(ADB, ['shell', 'pm', 'path', 'android'], { encoding: 'utf8' });
      if ((pm.stdout || '').includes('package:')) {
        console.log('Android emulator boot completed.');
        return true;
      }
    }
    await sleep(2000);
  }
  throw new Error('Timed out waiting for Android emulator boot');
}

function stopEmulator() {
  console.log('Shutting down Android emulator...');
  spawnSync(ADB, ['emu', 'kill'], { stdio: 'ignore' });
}

let metroProc = null;
let startedEmu = false;

if (!process.env.IOS_UDID) {
  console.error('Set IOS_UDID to the simulator to test on (xcrun simctl list devices). It is shut down after the iOS gates.');
  process.exit(2);
}

try {
  // 0. Rebuild compiled JS package output so Metro always serves committed src/
  console.log('\n>>> npm run build');
  execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });

  // 1. TypeScript gate
  runNode('scripts/run-ts-gate.mjs', [], { allowFail: true });

  // 2. Native builds
  const iosBuildExit = runNode('scripts/run-build-ios.mjs', [], { allowFail: true });
  const androidBuildExit = runNode('scripts/run-build-android.mjs', [], { allowFail: true });

  // 3. Start Metro for JS bundles
  metroProc = await startMetro();

  // 4. iOS gates
  if (iosBuildExit === 0) {
    console.log('\n>>> Installing iOS simulator app...');
    spawnSync('xcrun', ['simctl', 'boot', IOS_UDID], { stdio: 'ignore' });
    execFileSync('xcrun', ['simctl', 'install', IOS_UDID, IOS_APP], { stdio: 'inherit' });
    runNode('scripts/run-ios-gates.mjs', [], { allowFail: true });
    runNode('scripts/run-viewport.mjs', ['ios'], { allowFail: true });
    runNode('scripts/run-chrome.mjs', ['ios'], { allowFail: true });
    runNode('scripts/run-formats.mjs', ['ios'], { allowFail: true });
    // Two running phones slow a 16 GB machine down enough to make gates time out.
    spawnSync('xcrun', ['simctl', 'shutdown', IOS_UDID], { stdio: 'ignore' });
  } else {
    console.error('Skipping iOS gates because G-BUILD-IOS failed.');
  }

  // 5. Android emulator + gates + S1a probes
  if (androidBuildExit === 0) {
    startedEmu = await startEmulator();
    execFileSync(ADB, ['reverse', 'tcp:8081', 'tcp:8081'], { stdio: 'inherit' });
    console.log('\n>>> Installing Android debug APK...');
    execFileSync(ADB, ['install', '-r', ANDROID_APK], { stdio: 'inherit' });
    runNode('scripts/run-android-gates.mjs', [], { allowFail: true });
    runNode('scripts/run-viewport.mjs', ['android'], { allowFail: true });
    runNode('scripts/run-chrome.mjs', ['android'], { allowFail: true });
    runNode('scripts/run-formats.mjs', ['android'], { allowFail: true });
    runNode('scripts/run-s1a.mjs', [], { allowFail: true });
  } else {
    console.error('Skipping Android gates because G-BUILD-ANDROID failed.');
  }

  // 6. Composite gates
  runNode('scripts/run-bench-meta.mjs', [], { allowFail: true });
  runNode('scripts/run-parity.mjs', [], { allowFail: true });
  runNode('scripts/verify.selftest.mjs', ['--record'], { allowFail: true });
} finally {
  if (startedEmu) {
    stopEmulator();
  }
  stopProcessGroup(metroProc, 'Metro');
}

// 7. Regenerate manifest and verify
runNode('scripts/generate-manifest.mjs');
const verifyExit = runNode('scripts/verify.mjs', [], { allowFail: true });
process.exit(verifyExit);
