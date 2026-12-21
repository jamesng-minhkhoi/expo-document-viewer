// Records G-IOS-VIEWPORT / G-ANDROID-VIEWPORT: where things land on screen, not just what events say.
// Usage: node scripts/run-viewport.mjs ios|android
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { writeRunMeta } from './lib/run-meta.mjs';
import { VIEWPORT_SHOTS, checkViewport } from './lib/viewport.mjs';

const platform = process.argv[2];
if (!['ios', 'android'].includes(platform)) throw new Error('usage: run-viewport.mjs ios|android');
const APP = 'com.edv.example';
const UDID = process.env.IOS_UDID || '3D3EA7B1-31C6-489A-A6B8-2E9C7DB7CD97';
const ADB = path.join(process.env.ANDROID_HOME || '/opt/homebrew/share/android-commandlinetools', 'platform-tools/adb');
const gateId = `G-${platform.toUpperCase()}-VIEWPORT`;
const dir = path.join(process.cwd(), 'evidence', gateId);
fs.mkdirSync(dir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = { stdio: 'ignore' };

const driver = platform === 'ios'
  ? {
      docs: () => path.join(execFileSync('xcrun', ['simctl', 'get_app_container', UDID, APP, 'data'], { encoding: 'utf8' }).trim(), 'Documents'),
      open(name) {
        spawnSync('xcrun', ['simctl', 'terminate', UDID, APP], quiet);
        fs.rmSync(path.join(this.docs(), `edv-results/${name}.json`), { force: true });
        fs.writeFileSync(path.join(this.docs(), 'edv-scenario.txt'), name + '\n');
        execFileSync('xcrun', ['simctl', 'launch', UDID, APP], quiet);
      },
      result(name) {
        try { return JSON.parse(fs.readFileSync(path.join(this.docs(), `edv-results/${name}.json`), 'utf8')); } catch { return null; }
      },
      // simctl can be denied writing into a folder under ~/Documents when launched from a script; write to temp and copy.
      shot(out) {
        const tmp = path.join(os.tmpdir(), `edv-${process.pid}-${path.basename(out)}`);
        execFileSync('xcrun', ['simctl', 'io', UDID, 'screenshot', tmp], { stdio: ['ignore', 'ignore', 'inherit'] });
        fs.copyFileSync(tmp, out);
        fs.rmSync(tmp, { force: true });
      },
      alive: () => spawnSync('xcrun', ['simctl', 'spawn', UDID, 'launchctl', 'list'], { encoding: 'utf8' }).stdout.includes(APP),
    }
  : {
      open(name) {
        spawnSync(ADB, ['shell', 'am', 'force-stop', APP], quiet);
        spawnSync(ADB, ['shell', 'run-as', APP, 'rm', '-f', `files/edv-results/${name}.json`], quiet);
        execFileSync(ADB, ['shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', `edvexample://scenario/${name}`, APP], quiet);
      },
      result(name) {
        const r = spawnSync(ADB, ['exec-out', 'run-as', APP, 'cat', `files/edv-results/${name}.json`], { encoding: 'utf8' });
        try { return JSON.parse(r.stdout); } catch { return null; }
      },
      shot: (out) => fs.writeFileSync(out, execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 2 ** 25 })),
      alive: () => (spawnSync(ADB, ['shell', 'pidof', APP], { encoding: 'utf8' }).stdout || '').trim() !== '',
    };

const startedAt = new Date().toISOString();
const meta = {};
const log = [];
let alive = true;
for (const name of VIEWPORT_SHOTS) {
  driver.open(name);
  for (let i = 0; i < 75 && !meta[name]; i++) {
    await sleep(400);
    meta[name] = driver.result(name);
  }
  await sleep(900);
  driver.shot(path.join(dir, `${name}.png`));
  alive = driver.alive() && alive;
  log.push(`${name}: ${meta[name] ? 'captured' : 'TIMEOUT'}`);
}
const reason = VIEWPORT_SHOTS.every((n) => meta[n]) ? checkViewport((f) => path.join(dir, f), meta) : 'a scenario timed out';
log.push(`result: ${reason ?? 'ok'}`);
console.log(log.join('\n'));
fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(meta, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'crash-check.json'), JSON.stringify({ processAlive: alive, newCrashReports: alive ? 0 : 1 }, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
writeRunMeta(gateId, {
  command: `node scripts/run-viewport.mjs ${platform}`,
  cwd: process.cwd(),
  startedAt,
  exitCode: reason || !alive ? 1 : 0,
  toolVersions: { platform, device: platform === 'ios' ? UDID : 'emulator' },
}, process.cwd());
process.exitCode = reason ? 1 : 0;
