#!/usr/bin/env node

// Checks the Jetpack Compose half of the library on any machine with an Android SDK and a JDK:
// runs the library's unit tests, compiles the library, its gallery and the gallery app with
// warnings as errors, and leaves the app at gallery-app/build/outputs/apk/debug/.
// Run from anywhere: node packages/mobile-ui/android/scripts/verify.mjs [gradle tasks]

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = join(dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';

// Gradle finds the SDK through ANDROID_HOME. A machine that does not set it has the SDK where
// Android Studio puts it.
function studioSdk() {
  if (windows) return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Android', 'Sdk');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Android', 'sdk');
  return join(homedir(), 'Android', 'Sdk');
}

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || studioSdk();
if (!existsSync(sdk)) {
  console.error(`No Android SDK at ${sdk}; set ANDROID_HOME.`);
  process.exit(1);
}
console.log(`Android SDK: ${sdk}`);
console.log(`JDK: ${process.env.JAVA_HOME || 'the java on PATH'}`);

const tasks = process.argv.slice(2);
if (tasks.length === 0) tasks.push(':nessie-ui:testDebugUnitTest', ':gallery-app:assembleDebug');
const gradle = ['--no-daemon', '--console=plain', ...tasks];
// A snapshot taken on Windows carries no executable bit, so the wrapper is run through sh.
const [command, args] = windows
  ? ['cmd.exe', ['/d', '/c', 'gradlew.bat', ...gradle]]
  : ['sh', ['./gradlew', ...gradle]];
const result = spawnSync(command, args, { cwd: project, stdio: 'inherit', env: { ...process.env, ANDROID_HOME: sdk } });
if (result.error) {
  console.error(`Gradle did not start: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
