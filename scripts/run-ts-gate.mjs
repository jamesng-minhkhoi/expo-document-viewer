import { execFileSync, spawnSync } from 'node:child_process';
import { sourceTree } from './lib/sourcetree.mjs';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'evidence/G-TS');
fs.mkdirSync(OUT_DIR, { recursive: true });

const startedAt = new Date().toISOString();
const logs = [];

function run(cmd, args) {
  logs.push(`\n$ ${cmd} ${args.join(' ')}\n`);
  const res = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8' });
  logs.push(res.stdout || '');
  logs.push(res.stderr || '');
  return res;
}

const tscRes = run('npx', ['tsc', '--noEmit']);
const lintRes = run('npx', ['eslint', 'src/']);
const jestRes = run('npx', ['jest', '--json', '--outputFile', path.join(OUT_DIR, 'jest-raw.json')]);

let jestCounts = { numTotalTests: 0, numPassedTests: 0, numFailedTests: 0 };
const jestJsonPath = path.join(OUT_DIR, 'jest-raw.json');
if (fs.existsSync(jestJsonPath)) {
  const j = JSON.parse(fs.readFileSync(jestJsonPath, 'utf8'));
  jestCounts = {
    numTotalTests: j.numTotalTests ?? 0,
    numPassedTests: j.numPassedTests ?? 0,
    numFailedTests: j.numFailedTests ?? 0,
  };
}

const exitCode = tscRes.status === 0 && lintRes.status === 0 && jestRes.status === 0 ? 0 : 1;
const gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

fs.writeFileSync(path.join(OUT_DIR, 'output.log'), logs.join(''));
fs.writeFileSync(
  path.join(OUT_DIR, 'result.json'),
  JSON.stringify(
    {
      typecheckExitCode: tscRes.status ?? 1,
      lintExitCode: lintRes.status ?? 1,
      jestExitCode: jestRes.status ?? 1,
      ...jestCounts,
    },
    null,
    2
  ) + '\n'
);
fs.writeFileSync(
  path.join(OUT_DIR, 'run.json'),
  JSON.stringify(
    {
      command: 'node scripts/run-ts-gate.mjs (tsc --noEmit && eslint src/ && jest)',
      cwd: ROOT,
      startedAt,
      endedAt: new Date().toISOString(),
      exitCode,
      gitSha,
      sourceTree: sourceTree(),
      toolVersions: { node: process.version },
    },
    null,
    2
  ) + '\n'
);

console.log(`G-TS exit=${exitCode} tsc=${tscRes.status} lint=${lintRes.status} jest=${jestRes.status} tests=${jestCounts.numPassedTests}/${jestCounts.numTotalTests}`);
process.exit(exitCode);
