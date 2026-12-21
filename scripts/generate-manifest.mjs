import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const evidenceDir = path.join(root, 'evidence');
const manifestPath = path.join(evidenceDir, 'MANIFEST.json');

function walkFiles(dir, baseDir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      // Do not hash MANIFEST.json or REPORT.md into the manifest itself.
      if (rel === 'MANIFEST.json' || rel === 'REPORT.md') continue;
      results.push({ full, rel });
    }
  }
  return results;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

let gitSha = 'unknown';
try {
  gitSha = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
} catch {
  // ignore
}

const files = {};
for (const item of walkFiles(evidenceDir, evidenceDir).sort((a, b) => a.rel.localeCompare(b.rel))) {
  files[item.rel] = sha256File(item.full);
}

const manifest = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  gitSha,
  fileCount: Object.keys(files).length,
  files,
};

fs.mkdirSync(evidenceDir, { recursive: true });
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote ${manifestPath} with ${manifest.fileCount} files`);
