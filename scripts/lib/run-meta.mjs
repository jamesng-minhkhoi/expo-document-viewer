import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { sourceTree } from './sourcetree.mjs';

export function getGitSha(cwd = process.cwd()) {
  return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd }).trim();
}

export function writeRunMeta(
  gateId,
  { command, cwd = process.cwd(), startedAt, exitCode, toolVersions = {}, status, blockedReason },
  rootDir = process.cwd(),
) {
  const dir = path.join(rootDir, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  const payload = {
    command,
    cwd,
    startedAt,
    endedAt: new Date().toISOString(),
    exitCode,
    gitSha: getGitSha(rootDir),
    sourceTree: sourceTree(rootDir),
    toolVersions: { node: process.version, ...toolVersions },
  };
  if (status) payload.status = status;
  if (blockedReason) payload.blockedReason = blockedReason;
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(payload, null, 2) + '\n');
  return payload;
}

export function writeSummaryJson(gateId, summary, rootDir = process.cwd()) {
  const dir = path.join(rootDir, 'evidence', gateId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
}
