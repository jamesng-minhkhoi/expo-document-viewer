import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { writeRunMeta } from './lib/run-meta.mjs';

const ROOT = process.cwd();
const ANDROID_DIR = path.join(ROOT, 'example/android');
const OUT_DIR = path.join(ROOT, 'evidence/G-BUILD-ANDROID');
const JAVA_HOME = process.env.JAVA_HOME_17 || '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home';
const ANDROID_HOME = process.env.ANDROID_HOME || '/opt/homebrew/share/android-commandlinetools';

fs.mkdirSync(OUT_DIR, { recursive: true });

const args = ['assembleDebug', '--no-daemon', '-Pkotlin.compiler.execution.strategy=in-process'];
const cmdDisplay = `./gradlew ${args.join(' ')}`;
const startedAt = new Date().toISOString();

const env = {
  ...process.env,
  JAVA_HOME,
  ANDROID_HOME,
  ANDROID_SDK_ROOT: ANDROID_HOME,
  PATH: `${JAVA_HOME}/bin:${ANDROID_HOME}/platform-tools:${process.env.PATH || ''}`,
};

const res = spawnSync('./gradlew', args, {
  cwd: ANDROID_DIR,
  env,
  encoding: 'utf8',
  maxBuffer: 100 * 1024 * 1024,
});

const fullOutput = (res.stdout || '') + (res.stderr || '');
fs.writeFileSync(path.join(OUT_DIR, 'output.log'), fullOutput);

const exitCode = res.status ?? 1;
writeRunMeta('G-BUILD-ANDROID', {
  command: cmdDisplay,
  cwd: ANDROID_DIR,
  startedAt,
  exitCode,
  toolVersions: {
    javaHome: JAVA_HOME,
    androidSdk: ANDROID_HOME,
    ndk: '27.1.12297006',
  },
}, ROOT);

console.log(`G-BUILD-ANDROID exit=${exitCode} (log bytes=${fullOutput.length})`);
process.exit(exitCode);
