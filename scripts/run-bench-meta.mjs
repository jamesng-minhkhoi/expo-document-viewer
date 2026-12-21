import fs from 'node:fs';
import path from 'node:path';

import { writeRunMeta } from './lib/run-meta.mjs';

const ROOT = process.cwd();
const DIR = path.join(ROOT, 'evidence/G-BENCH-SMOKE');
fs.mkdirSync(DIR, { recursive: true });

const startedAt = new Date().toISOString();
const iosPath = path.join(DIR, 'bench-ios.json');
const andPath = path.join(DIR, 'bench-android.json');
const hasIos = fs.existsSync(iosPath);
const hasAnd = fs.existsSync(andPath);

const log = [
  `bench-ios.json present: ${hasIos}`,
  `bench-android.json present: ${hasAnd}`,
];
if (hasIos) {
  const b = JSON.parse(fs.readFileSync(iosPath, 'utf8'));
  log.push(`ios scenarios=${b.scenarios?.length ?? 0} env=${b.environment}`);
}
if (hasAnd) {
  const b = JSON.parse(fs.readFileSync(andPath, 'utf8'));
  log.push(`android scenarios=${b.scenarios?.length ?? 0} env=${b.environment}`);
}

const exitCode = hasIos && hasAnd ? 0 : 1;
fs.writeFileSync(path.join(DIR, 'output.log'), log.join('\n') + '\n');
writeRunMeta('G-BENCH-SMOKE', {
  command: 'node scripts/run-bench-meta.mjs (wraps bench-ios.json + bench-android.json)',
  cwd: ROOT,
  startedAt,
  exitCode,
}, ROOT);

console.log(`G-BENCH-SMOKE exit=${exitCode}`);
process.exit(exitCode);
