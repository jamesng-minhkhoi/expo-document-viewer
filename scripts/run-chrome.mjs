// Records G-IOS-CHROME / G-ANDROID-CHROME: real swipes and taps, and what onScrollIntent and onTap said about them.
// Usage: node scripts/run-chrome.mjs ios|android
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { checkChrome } from './lib/chrome.mjs';
import { APP, UDID, createDriver } from './lib/driver.mjs';
import { writeRunMeta } from './lib/run-meta.mjs';

const platform = process.argv[2];
if (!['ios', 'android'].includes(platform)) throw new Error('usage: run-chrome.mjs ios|android');
const gateId = `G-${platform.toUpperCase()}-CHROME`;
const dir = path.join(process.cwd(), 'evidence', gateId);
fs.mkdirSync(dir, { recursive: true });
const driver = createDriver(platform);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAESTRO = path.join(os.homedir(), '.maestro/bin/maestro');
const DEVICE = platform === 'ios' ? UDID : process.env.ANDROID_SERIAL || 'emulator-5554';

const once = 'retryTapIfNoChange: false';
const button = (id) => `- tapOn: { id: "${id}", ${once} }`;
const point = (at) => `- tapOn: { point: "${at}", ${once} }`;
const swipe = (from, to, duration) => `- swipe: { start: "50%,${from}%", end: "50%,${to}%", duration: ${duration} }`;
// Android ignores a second tap within 40 ms, and Maestro's real gap is about 100 ms shorter than its delay there.
const doubleTap = `- doubleTapOn: { point: "60%,50%", delay: ${platform === 'android' ? 250 : 120}, ${once} }`;
const pause = (ms) => `- evalScript: \${const t = Date.now() + ${ms}; while (Date.now() < t) {}}`;
const step = [pause(700), button('chrome-step')];
const down = swipe(70, 40, 400);
const flingDown = swipe(75, 25, 120);
const flingUp = swipe(25, 75, 120);

const chromeFlow = [
  '- extendedWaitUntil: { visible: { id: "chrome-step" }, timeout: 20000 }',
  pause(1000),
  down, ...step,
  down, ...step,
  swipe(40, 65, 400), ...step,
  point('60%,50%'), ...step,
  button('chrome-goto'), pause(700), ...step,
  down, ...step,
  button('chrome-near-end'), pause(700), ...Array(5).fill(flingDown), ...step,
  button('chrome-near-top'), pause(700), ...Array(5).fill(flingUp), ...step,
  doubleTap, pause(600), ...step,
  doubleTap, pause(600), ...step,
];
// The same link boxes the LINKS gates tap.
const linksFlow = platform === 'ios'
  ? [point('50%,32%'), pause(900), point('50%,49%'), pause(900)]
  : [point('50%,25%'), pause(900), point('50%,43%'), pause(900)];

function maestro(name, lines) {
  const file = path.join(os.tmpdir(), `edv-${process.pid}-${name}.yaml`);
  fs.writeFileSync(file, [`appId: ${APP}`, '---', ...lines, ''].join('\n'));
  const r = spawnSync(MAESTRO, ['--device', DEVICE, 'test', file], { encoding: 'utf8', timeout: 240000 });
  fs.rmSync(file, { force: true });
  return `${name}: maestro exit ${r.status}\n${r.stdout ?? ''}${r.stderr ?? ''}`;
}

const startedAt = new Date().toISOString();
const log = [];
const trace = {};
for (const [name, flow] of [['chrome', chromeFlow], ['chrome-links', linksFlow]]) {
  driver.open(name);
  for (let i = 0; i < 60 && !driver.result(name); i++) await sleep(400);
  await sleep(1500);
  log.push(maestro(name, flow));
  await sleep(500);
  trace[name] = driver.result(name);
  driver.shot(path.join(dir, `${name}.png`));
}
const alive = driver.alive();
const reason = checkChrome(trace);
log.push(`result: ${reason ?? 'ok'}`);
console.log(log.join('\n'));
fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify(trace, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'crash-check.json'), JSON.stringify({ processAlive: alive, newCrashReports: alive ? 0 : 1 }, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'output.log'), log.join('\n').replaceAll(os.homedir(), '~') + '\n');
writeRunMeta(gateId, {
  command: `node scripts/run-chrome.mjs ${platform}`,
  cwd: process.cwd(),
  startedAt,
  exitCode: reason || !alive ? 1 : 0,
  toolVersions: { platform, device: platform === 'ios' ? UDID : 'emulator' },
}, process.cwd());
process.exitCode = reason || !alive ? 1 : 0;
