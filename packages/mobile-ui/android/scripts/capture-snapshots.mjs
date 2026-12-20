#!/usr/bin/env node

// Installs the Jetpack Compose gallery app onto a connected Android emulator or device, triggers
// its built-in phone + tablet snapshot exporter, and pulls every PNG into
// `packages/mobile-ui/android/.artifacts/snapshots/<phone|tablet>/<page>-<light|dark>.png`.
//
// Usage:
//   node packages/mobile-ui/android/scripts/capture-snapshots.mjs [--apk <path>] [--serial <id>] [--out <dir>]

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const androidRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';
const appId = 'works.nessie.ui.galleryapp';
const remoteSnapshotsDir = `/sdcard/Android/data/${appId}/files/snapshots`;

function parseArgs(argv) {
  const options = { apk: null, serial: null, out: join(androidRoot, '.artifacts', 'snapshots'), formFactors: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apk' && argv[i + 1]) options.apk = resolve(argv[++i]);
    else if (arg === '--serial' && argv[i + 1]) options.serial = argv[++i];
    else if (arg === '--out' && argv[i + 1]) options.out = resolve(argv[++i]);
    else if (arg === '--form-factors' && argv[i + 1]) options.formFactors = argv[++i];
  }
  return options;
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
const adb = findAdb();
const adbArgs = (args) => (options.serial ? ['-s', options.serial, ...args] : args);
const runAdb = (args, extra = {}) =>
  execFileSync(adb, adbArgs(args), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...extra });

const devicesOutput = runAdb(['devices']);
const online = devicesOutput
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.trim().split(/\s+/))
  .filter((parts) => parts.length >= 2 && parts[1] === 'device')
  .map((parts) => parts[0]);

if (online.length === 0) {
  console.error('No connected Android emulator or device found via adb.');
  process.exit(1);
}
const serial = options.serial ?? online[0];
options.serial = serial;

const apkPath =
  options.apk ?? join(androidRoot, 'gallery-app', 'build', 'outputs', 'apk', 'debug', 'gallery-app-debug.apk');

if (!existsSync(apkPath)) {
  console.log('Gallery APK not found; building :gallery-app:assembleDebug...');
  const build = spawnSync(process.execPath, [join(androidRoot, 'scripts', 'verify.mjs'), ':gallery-app:assembleDebug'], {
    stdio: 'inherit',
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

console.log(`Installing ${apkPath} on ${serial}...`);
runAdb(['install', '-r', apkPath]);
runAdb(['shell', 'rm', '-rf', remoteSnapshotsDir]);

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
];
if (options.formFactors) startArgs.push('--es', 'form_factors', options.formFactors);

console.log('Exporting Compose gallery snapshots (phone + tablet, light + dark)...');
runAdb(startArgs);

const deadline = Date.now() + 300_000;
let doneLine = '';
while (Date.now() < deadline) {
  try {
    const marker = runAdb(['shell', 'cat', `${remoteSnapshotsDir}/done.txt`]).trim();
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

rmSync(options.out, { recursive: true, force: true });
mkdirSync(options.out, { recursive: true });

for (const factor of ['phone', 'tablet']) {
  const target = join(options.out, factor);
  try {
    runAdb(['shell', 'test', '-d', `${remoteSnapshotsDir}/${factor}`]);
    runAdb(['pull', `${remoteSnapshotsDir}/${factor}`, options.out]);
  } catch {
    // Form factor may have been skipped via --form-factors.
  }
  if (!existsSync(target)) continue;
}

console.log(`${doneLine} -> ${options.out}`);
