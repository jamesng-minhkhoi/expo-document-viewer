// Drives the example app on a simulator or emulator: open a scenario, read its result file, take a screenshot.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const APP = 'com.edv.example';
export const UDID = process.env.IOS_UDID || '3D3EA7B1-31C6-489A-A6B8-2E9C7DB7CD97';
const ADB = path.join(process.env.ANDROID_HOME || '/opt/homebrew/share/android-commandlinetools', 'platform-tools/adb');
const quiet = { stdio: 'ignore' };

export const createDriver = (platform) => platform === 'ios'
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
