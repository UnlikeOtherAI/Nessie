#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const legacyBundleId = 'com.km.nessie';
const releaseBundleId = 'com.unlikeotherai.nessie';
const releaseAppleTeamId = '23B7GTLBN7';
// The two apps built from mobile/ (mobile/variants): pinned here, independently
// of the checkout, so an artifact can only ever be one of them. Each keeps its
// own container and sign-in; neither ever replaces the other.
const releaseApps = new Map([
  [releaseBundleId, { name: 'Nessie', legacyBundleIds: [legacyBundleId] }],
  ['works.nessie.family', { name: 'Nessie Family', legacyBundleIds: [] }],
]);
const mobileConfig = JSON.parse(readFileSync(new URL('../mobile/app.json', import.meta.url), 'utf8')).expo;

function runCommand(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 120_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} failed: ${result.stderr || result.stdout || result.status}`);
  }
  return { stdout: result.stdout, stderr: result.stderr };
}

/** App identity, rather than its display name, owns the device's login storage. */
export function planIosInstall({ installedBundleIds, bundleId, replacingBundleId, newApp = false }) {
  const release = releaseApps.get(bundleId);
  if (!release) throw new Error(`${bundleId} is not one of the apps this installer knows.`);
  if (newApp && replacingBundleId) throw new Error('Choose either --new-app or --replacing-bundle-id.');
  if (replacingBundleId) {
    if (!installedBundleIds.includes(replacingBundleId)) {
      throw new Error(`The expected app ${replacingBundleId} is not installed on this device.`);
    }
    if (replacingBundleId !== bundleId) {
      throw new Error(
        `${bundleId} cannot update ${replacingBundleId}: iPadOS keeps their sign-ins in separate app containers. `
        + 'The existing app and its login must remain intact. A separate installation requires --new-app.',
      );
    }
    return 'update';
  }
  if (newApp) {
    if (installedBundleIds.includes(bundleId)) {
      throw new Error(`${bundleId} is already installed; identify it with --replacing-bundle-id ${bundleId}.`);
    }
    return 'new-install';
  }
  const legacy = release.legacyBundleIds.find(id => installedBundleIds.includes(id));
  if (legacy) {
    throw new Error(
      `Legacy ${release.name} (${legacy}) is installed. ${bundleId} has separate login storage, `
      + `even though both apps are named ${release.name}. To update an existing current app, explicitly name it with `
      + `--replacing-bundle-id ${bundleId}. Use --new-app only for an explicitly requested separate installation.`,
    );
  }
  return installedBundleIds.includes(bundleId) ? 'update' : 'new-install';
}

/** Read-only preflight completes before either install or launch is allowed. */
export function installIosDevice(options, run = runCommand) {
  if (!options.device || !options.app) throw new Error('--device and --app are required.');
  if (mobileConfig.ios.bundleIdentifier !== releaseBundleId || mobileConfig.ios.appleTeamId !== releaseAppleTeamId) {
    throw new Error('This checkout does not use the current UnlikeOtherAI Nessie release identity.');
  }
  const expected = options.bundleId ?? releaseBundleId;
  if (!releaseApps.has(expected)) throw new Error(`${expected} is not one of the apps this installer knows.`);
  const appPath = resolve(options.app);
  if (!appPath.endsWith('.app')) throw new Error('--app must point to an extracted .app bundle.');
  const plist = resolve(appPath, 'Info.plist');
  const plistValue = key => run('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist]).stdout.trim();
  const bundleId = plistValue('CFBundleIdentifier');
  if (bundleId !== expected) {
    throw new Error(`Expected release identity ${expected}; artifact contains ${bundleId}.`);
  }
  const version = `${plistValue('CFBundleShortVersionString')} (${plistValue('CFBundleVersion')})`;
  run('codesign', ['--verify', '--deep', '--strict', appPath]);
  const signature = run('codesign', ['--display', '--verbose=4', appPath]);
  const signatureFields = new Map(`${signature.stdout}\n${signature.stderr}`.split(/\r?\n/)
    .map(line => {
      const separator = line.indexOf('=');
      return [line.slice(0, separator), line.slice(separator + 1)];
    }));
  if (signatureFields.get('TeamIdentifier') !== releaseAppleTeamId
    || signatureFields.get('Identifier') !== bundleId) {
    throw new Error(`The artifact signature does not match ${releaseApps.get(bundleId).name}’s configured `
      + 'Apple team and bundle identity.');
  }
  const inventory = JSON.parse(run('xcrun', [
    'devicectl', 'device', 'info', 'apps', '--device', options.device,
    '--include-all-apps', '--json-output', '-', '--timeout', '30',
  ]).stdout);
  const apps = inventory.result?.apps;
  if (!Array.isArray(apps) || inventory.result.defaultAppsIncluded !== true
    || apps.some(app => typeof app?.bundleIdentifier !== 'string')) {
    throw new Error('Could not read the complete installed app identities; nothing was installed or launched.');
  }
  const action = planIosInstall({
    installedBundleIds: apps.map(app => app.bundleIdentifier),
    bundleId,
    replacingBundleId: options.replacingBundleId,
    newApp: options.newApp,
  });
  const result = { action, bundleId, version, device: options.device, checkOnly: Boolean(options.checkOnly) };
  if (options.checkOnly) return result;
  run('xcrun', ['devicectl', 'device', 'install', 'app', '--device', options.device,
    '--timeout', '90', appPath]);
  run('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', options.device,
    '--terminate-existing', '--timeout', '30', bundleId]);
  return result;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const { values } = parseArgs({ options: {
      device: { type: 'string' },
      app: { type: 'string' },
      'bundle-id': { type: 'string' },
      'replacing-bundle-id': { type: 'string' },
      'new-app': { type: 'boolean', default: false },
      'check-only': { type: 'boolean', default: false },
    } });
    const result = installIosDevice({
      device: values.device, app: values.app, bundleId: values['bundle-id'],
      replacingBundleId: values['replacing-bundle-id'],
      newApp: values['new-app'], checkOnly: values['check-only'],
    });
    console.log(`${result.checkOnly ? 'Preflight passed' : 'Installed and launched'}: `
      + `${result.bundleId} ${result.version} on ${result.device} (${result.action}).`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
