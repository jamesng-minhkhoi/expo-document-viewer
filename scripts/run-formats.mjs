// Records G-IOS-FORMATS / G-ANDROID-FORMATS: opens every non-PDF fixture on a device and photographs the pages.
// Usage: node scripts/run-formats.mjs ios|android [output folder]
import fs from 'node:fs';
import path from 'node:path';

import { UDID, createDriver } from './lib/driver.mjs';
import { GIF_SHOTS, SHOTS, checkFormats } from './lib/formats.mjs';
import { writeRunMeta } from './lib/run-meta.mjs';

const platform = process.argv[2];
if (!['ios', 'android'].includes(platform)) throw new Error('usage: run-formats.mjs ios|android');
const gateId = `G-${platform.toUpperCase()}-FORMATS`;
const dir = path.resolve(process.argv[3] ?? path.join('evidence', gateId));
fs.mkdirSync(dir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const driver = createDriver(platform);
const startedAt = new Date().toISOString();
const log = [];
let alive = true;

async function run(name, seconds) {
  driver.open(name);
  let result = null;
  for (let i = 0; i < seconds * 2.5 && !result; i++) {
    await sleep(400);
    result = driver.result(name);
  }
  alive = driver.alive() && alive;
  log.push(`${name}: ${result ? 'captured' : 'TIMEOUT'}`);
  return result;
}

const trace = (await run('formats', 90)) ?? driver.result('formats-partial');
for (const shot of SHOTS) {
  await run(`format-${shot}`, 20);
  await sleep(900);
  driver.shot(path.join(dir, `${shot}.png`));
}
await run('format-moving-gif', 20);
for (let i = 0; i < GIF_SHOTS; i++) {
  driver.shot(path.join(dir, `moving-gif-${i}.png`));
  await sleep(370);
}
const reason = checkFormats((f) => path.join(dir, f), trace);
log.push(`result: ${reason ?? 'ok'}`);
console.log(log.join('\n'));
fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(trace, null, 2) + '\n');
if (!process.argv[3]) {
  fs.writeFileSync(path.join(dir, 'crash-check.json'), JSON.stringify({ processAlive: alive, newCrashReports: alive ? 0 : 1 }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n') + '\n');
  writeRunMeta(gateId, {
    command: `node scripts/run-formats.mjs ${platform}`,
    cwd: process.cwd(),
    startedAt,
    exitCode: reason || !alive ? 1 : 0,
    toolVersions: { platform, device: platform === 'ios' ? UDID : 'emulator' },
  }, process.cwd());
}
process.exitCode = reason || !alive ? 1 : 0;
