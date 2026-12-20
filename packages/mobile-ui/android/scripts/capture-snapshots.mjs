#!/usr/bin/env node

// Installs a built Jetpack Compose gallery APK onto a connected Android emulator or device, runs
// its phone + tablet snapshot exporter in an isolated run directory, verifies every expected PNG,
// and stages/replaces only the `phone/` and `tablet/` subfolders under `--out`.
//
// Usage:
//   node packages/mobile-ui/android/scripts/capture-snapshots.mjs --apk <path> [--serial <id>]
//     [--out <dir>] [--form-factors phone,tablet] [--build-local]

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const androidRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(androidRoot, '../../..');
const windows = process.platform === 'win32';
const appId = 'works.nessie.ui.galleryapp';

function parseArgs(argv) {
  const options = {
    apk: null,
    serial: null,
    out: join(androidRoot, '.artifacts', 'snapshots'),
    formFactors: ['phone', 'tablet'],
    buildLocal: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apk' && argv[i + 1]) options.apk = resolve(argv[++i]);
    else if (arg === '--serial' && argv[i + 1]) options.serial = argv[++i];
    else if (arg === '--out' && argv[i + 1]) options.out = resolve(argv[++i]);
    else if (arg === '--build-local') options.buildLocal = true;
    else if (arg === '--form-factors' && argv[i + 1]) {
      options.formFactors = argv[++i]
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s === 'phone' || s === 'tablet');
    }
  }
  return options;
}

function assertSafeOutputDir(dir) {
  const normalized = resolve(dir);
  const parsed = parse(normalized);
  const forbidden = new Set([parsed.root, resolve(homedir()), repoRoot, resolve(androidRoot)]);
  if (forbidden.has(normalized)) {
    console.error(`Refusing unsafe --out target: ${normalized}`);
    process.exit(1);
  }
}

function findAdb() {
  const studioSdk = windows
    ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Android', 'Sdk')
    : process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Android', 'sdk')
      : join(homedir(), 'Android', 'Sdk');
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || studioSdk;
  const candidate = join(sdk, 'platform-tools', windows ? 'adb.exe' : 'adb');
  return existsSync(candidate) ? candidate : 'adb';
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const options = parseArgs(process.argv.slice(2));
if (options.formFactors.length === 0) {
  console.error('Specify at least one valid form factor (phone or tablet).');
  process.exit(1);
}
assertSafeOutputDir(options.out);

const adb = findAdb();
const adbArgs = (args) => (options.serial ? ['-s', options.serial, ...args] : args);
const runAdb = (args, extra = {}) =>
  execFileSync(adb, adbArgs(args), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...extra });

const online = runAdb(['devices'])
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.trim().split(/\s+/))
  .filter((parts) => parts.length >= 2 && parts[1] === 'device')
  .map((parts) => parts[0]);

if (online.length === 0) {
  console.error('No connected Android emulator or device found via adb.');
  process.exit(1);
}
if (!options.serial && online.length > 1) {
  console.error(`Multiple Android devices connected (${online.join(', ')}); pass --serial <id>.`);
  process.exit(1);
}
options.serial = options.serial ?? online[0];

const apkPath =
  options.apk ?? join(androidRoot, 'gallery-app', 'build', 'outputs', 'apk', 'debug', 'gallery-app-debug.apk');

if (!existsSync(apkPath)) {
  if (!options.buildLocal) {
    console.error(
      `Gallery APK not found at ${apkPath}. Build it via Bella (` +
        '`bella submit -C packages/mobile-ui compose`) and pass `--apk <path>`, or pass `--build-local`.',
    );
    process.exit(1);
  }
  console.log('Building :gallery-app:assembleDebug locally (--build-local)...');
  const build = spawnSync(process.execPath, [join(androidRoot, 'scripts', 'verify.mjs'), ':gallery-app:assembleDebug'], {
    stdio: 'inherit',
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const runId = `run-${Date.now()}-${process.pid}`;
const remoteRunDir = `/sdcard/Android/data/${appId}/files/snapshots/${runId}`;

console.log(`Installing ${apkPath} on ${options.serial}...`);
runAdb(['install', '-r', apkPath]);
runAdb(['shell', 'rm', '-rf', remoteRunDir]);

const startArgs = [
  'shell',
  'am',
  'start',
  '-W',
  '-n',
  `${appId}/.MainActivity`,
  '--es',
  'export_snapshots',
  '1',
  '--es',
  'run_id',
  runId,
  '--es',
  'form_factors',
  options.formFactors.join(','),
];

console.log(`Exporting Compose gallery snapshots (${options.formFactors.join(', ')}) [run=${runId}]...`);
runAdb(startArgs);

const deadline = Date.now() + 300_000;
let doneLine = '';
while (Date.now() < deadline) {
  try {
    const marker = runAdb(['shell', 'cat', `${remoteRunDir}/done.txt`]).trim();
    if (marker.includes('NESSIE_SNAPSHOTS_WRITTEN')) {
      doneLine = marker;
      break;
    }
  } catch {
    // Exporter still running.
  }
  sleep(1500);
}

if (!doneLine) {
  console.error('Timed out waiting for Compose gallery snapshot export.');
  process.exit(1);
}

const manifestLines = runAdb(['shell', 'cat', `${remoteRunDir}/manifest.txt`])
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean);
const reportedMatch = doneLine.match(/NESSIE_SNAPSHOTS_WRITTEN\s+(\d+)/);
const reportedCount = reportedMatch ? Number(reportedMatch[1]) : 0;
if (reportedCount === 0 || reportedCount !== manifestLines.length) {
  console.error(`Export count mismatch: done=${reportedCount}, manifest=${manifestLines.length}`);
  process.exit(1);
}

const staging = `${options.out}.staging-${process.pid}-${Date.now()}`;
mkdirSync(staging, { recursive: true });
try {
  for (const factor of options.formFactors) {
    runAdb(['pull', `${remoteRunDir}/${factor}`, staging]);
  }
  for (const rel of manifestLines) {
    const abs = join(staging, rel);
    if (!existsSync(abs) || statSync(abs).size === 0) {
      throw new Error(`Missing or empty pulled screenshot: ${rel}`);
    }
  }
  mkdirSync(options.out, { recursive: true });
  for (const factor of options.formFactors) {
    const destFactor = join(options.out, factor);
    rmSync(destFactor, { recursive: true, force: true });
    renameSync(join(staging, factor), destFactor);
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
  try {
    runAdb(['shell', 'rm', '-rf', remoteRunDir]);
  } catch {
    // Best-effort device cleanup.
  }
}

console.log(`${doneLine} (${manifestLines.length} verified) -> ${options.out}`);
