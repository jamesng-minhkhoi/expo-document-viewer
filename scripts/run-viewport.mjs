// Records G-IOS-VIEWPORT / G-ANDROID-VIEWPORT: where things land on screen, not just what events say.
// Usage: node scripts/run-viewport.mjs ios|android
import fs from 'node:fs';
import path from 'node:path';

import { UDID, createDriver } from './lib/driver.mjs';
import { writeRunMeta } from './lib/run-meta.mjs';
import { VIEWPORT_SHOTS, checkViewport } from './lib/viewport.mjs';

const platform = process.argv[2];
if (!['ios', 'android'].includes(platform)) throw new Error('usage: run-viewport.mjs ios|android');
const gateId = `G-${platform.toUpperCase()}-VIEWPORT`;
const dir = path.join(process.cwd(), 'evidence', gateId);
fs.mkdirSync(dir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const driver = createDriver(platform);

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
