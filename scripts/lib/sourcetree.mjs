// Freshness of evidence: a run is only proof of the code it ran against.
// We record the git tree hash of every source path at HEAD (plus whether the
// working tree was dirty) when a gate runs, and verify.mjs recomputes it.
// Evidence commits do not change these paths, so committing evidence keeps it valid.
import { execFileSync } from 'node:child_process';

export const SOURCE_PATHS = ['src', 'ios', 'android', 'plugin', 'example', 'conformance/fixtures', 'package.json'];

function git(args, cwd) {
  return execFileSync('git', args, { encoding: 'utf8', cwd }).trim();
}

export function sourceTree(cwd = process.cwd()) {
  const trees = {};
  for (const p of SOURCE_PATHS) {
    try {
      trees[p] = git(['rev-parse', `HEAD:${p}`], cwd);
    } catch {
      trees[p] = null;
    }
  }
  const dirty = git(['status', '--porcelain', '--', ...SOURCE_PATHS], cwd).length > 0;
  return { trees, dirty };
}

export function diffSourceTree(recorded, current) {
  const changed = [];
  if (!recorded || typeof recorded !== 'object' || !recorded.trees) return ['(no sourceTree recorded)'];
  for (const p of SOURCE_PATHS) {
    if ((recorded.trees[p] ?? null) !== (current.trees[p] ?? null)) changed.push(p);
  }
  return changed;
}
