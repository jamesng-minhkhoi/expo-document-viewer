import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { writeRunMeta } from './lib/run-meta.mjs';

const ROOT = process.cwd();
const EXAMPLE_DIR = path.join(ROOT, 'example');
const OUT_DIR = path.join(ROOT, 'evidence/G-BUILD-IOS');
const UDID = process.env.IOS_UDID || '3D3EA7B1-31C6-489A-A6B8-2E9C7DB7CD97';

fs.mkdirSync(OUT_DIR, { recursive: true });

const args = [
  '-workspace', 'ios/EDVExample.xcworkspace',
  '-scheme', 'EDVExample',
  '-configuration', 'Debug',
  '-sdk', 'iphonesimulator',
  '-destination', `id=${UDID}`,
  '-derivedDataPath', 'DerivedData',
  'build',
];
const cmdDisplay = `xcodebuild ${args.join(' ')}`;
const startedAt = new Date().toISOString();

const res = spawnSync('xcodebuild', args, {
  cwd: EXAMPLE_DIR,
  encoding: 'utf8',
  maxBuffer: 100 * 1024 * 1024,
});

const fullOutput = (res.stdout || '') + (res.stderr || '');
fs.writeFileSync(path.join(OUT_DIR, 'output.log'), fullOutput);

let xcodeVer = 'unknown';
try {
  xcodeVer = execFileSync('xcodebuild', ['-version'], { encoding: 'utf8' }).trim().replace(/\n/g, ' ');
} catch {
  // ignore
}

const exitCode = res.status ?? 1;
writeRunMeta('G-BUILD-IOS', {
  command: cmdDisplay,
  cwd: EXAMPLE_DIR,
  startedAt,
  exitCode,
  toolVersions: { xcode: xcodeVer, simulator: UDID },
}, ROOT);

console.log(`G-BUILD-IOS exit=${exitCode} (log bytes=${fullOutput.length})`);
process.exit(exitCode);
