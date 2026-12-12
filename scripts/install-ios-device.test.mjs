import assert from 'node:assert/strict';
import test from 'node:test';

import { installIosDevice } from './install-ios-device.mjs';

const current = 'com.unlikeotherai.nessie';
const legacy = 'com.km.nessie';
const family = 'works.nessie.family';
const options = { app: '/release/Nessie.app', device: 'physical-ipad' };
const familyOptions = { app: '/release/NessieFamily.app', device: 'physical-ipad', bundleId: family };

function deviceFixture(installed = [current], overrides = {}) {
  const commands = [];
  const run = (command, args) => {
    commands.push([command, ...args]);
    if (command.endsWith('PlistBuddy')) {
      const key = args[1];
      if (key === 'Print :CFBundleShortVersionString') return { stdout: '0.1.3\n', stderr: '' };
      if (key === 'Print :CFBundleVersion') return { stdout: '26\n', stderr: '' };
      return { stdout: `${overrides.bundleId ?? current}\n`, stderr: '' };
    }
    if (command === 'codesign' && args.includes('--verify') && overrides.invalidSignature) {
      throw new Error('Invalid code signature');
    }
    if (command === 'codesign') return {
      stdout: '', stderr: `Identifier=${overrides.signedIdentifier ?? overrides.bundleId ?? current}\nTeamIdentifier=${overrides.team ?? '23B7GTLBN7'}\n`,
    };
    if (args.includes('info')) return { stdout: JSON.stringify(overrides.inventory ?? {
      result: {
        defaultAppsIncluded: args.includes('--include-all-apps'),
        apps: [
          ...installed.map(bundleIdentifier => ({ bundleIdentifier, name: 'Nessie', builtByDeveloper: true })),
          ...(args.includes('--include-all-apps') ? overrides.distributionInstalled ?? [] : [])
            .map(bundleIdentifier => ({ bundleIdentifier, name: 'Nessie', builtByDeveloper: false })),
        ],
      },
    }), stderr: '' };
    if (args.includes('install') && overrides.installFailure) throw new Error('Device refused installation');
    return { stdout: '', stderr: '' };
  };
  return { commands, run, mutations: () => commands.filter(command =>
    command.includes('install') || command.includes('launch') || command.includes('uninstall')) };
}

test('a style update cannot silently switch from the signed-in legacy app to another container', () => {
  for (const installed of [[legacy], [legacy, current]]) {
    const fixture = deviceFixture(installed);
    assert.throws(() => installIosDevice(options, fixture.run), /separate login storage/);
    assert.deepEqual(fixture.mutations(), []);
  }
});

test('naming the legacy app as the update target refuses the new identity', () => {
  const fixture = deviceFixture([legacy, current]);
  assert.throws(() => installIosDevice({ ...options, replacingBundleId: legacy }, fixture.run),
    /cannot update.*separate app containers/);
  assert.deepEqual(fixture.mutations(), []);
});

test('a legacy TestFlight app hidden from the default inventory still prevents an identity switch', () => {
  for (const developerInstalled of [[], [current]]) {
    const fixture = deviceFixture(developerInstalled, { distributionInstalled: [legacy] });
    assert.throws(() => installIosDevice(options, fixture.run), /separate login storage/);
    assert.deepEqual(fixture.mutations(), []);
  }
});

test('a restricted or unconfirmed distribution-app inventory fails before changing the device', () => {
  for (const defaultAppsIncluded of [false, undefined]) {
    const fixture = deviceFixture([], { inventory: { result: { apps: [], defaultAppsIncluded } } });
    assert.throws(() => installIosDevice(options, fixture.run), /complete installed app identities/);
    assert.deepEqual(fixture.mutations(), []);
  }
});

test('an explicit current-app update works when both Nessie apps are installed', () => {
  const fixture = deviceFixture([legacy, current]);
  const result = installIosDevice({ ...options, replacingBundleId: current }, fixture.run);
  assert.equal(result.action, 'update');
  const [install, launch] = fixture.mutations();
  assert.equal(fixture.mutations().length, 2);
  assert.ok(install.includes('install'));
  assert.ok(launch.includes('launch'));
  assert.equal(launch.at(-1), current);
});

test('an ordinary update reuses the current identity without uninstalling it', () => {
  const fixture = deviceFixture();
  assert.equal(installIosDevice(options, fixture.run).action, 'update');
  assert.equal(fixture.mutations().some(command => command.includes('uninstall')), false);
});

test('an explicit separate installation preserves the legacy app', () => {
  const fixture = deviceFixture([legacy]);
  assert.equal(installIosDevice({ ...options, newApp: true }, fixture.run).action, 'new-install');
  assert.equal(fixture.mutations().some(command => command.includes('uninstall')), false);
});

test('a new device can install Nessie without an identity migration', () => {
  const fixture = deviceFixture([]);
  assert.equal(installIosDevice(options, fixture.run).action, 'new-install');
});

test('read-only preflight never installs or launches', () => {
  const fixture = deviceFixture([legacy, current]);
  const result = installIosDevice({ ...options, replacingBundleId: current, checkOnly: true }, fixture.run);
  assert.equal(result.checkOnly, true);
  assert.equal(result.action, 'update');
  assert.deepEqual(fixture.mutations(), []);
});

test('a failed install never launches an older installed binary', () => {
  const fixture = deviceFixture([current], { installFailure: true });
  assert.throws(() => installIosDevice(options, fixture.run), /Device refused/);
  assert.equal(fixture.mutations().length, 1);
  assert.ok(fixture.mutations()[0].includes('install'));
});

test('unreadable inventory fails before changing the device', () => {
  for (const inventory of [{}, { result: { apps: [{}] } }]) {
    const fixture = deviceFixture([], { inventory });
    assert.throws(() => installIosDevice(options, fixture.run), /Could not read/);
    assert.deepEqual(fixture.mutations(), []);
  }
});

test('another bundle, Apple team or invalid signature cannot be installed', () => {
  for (const overrides of [{ bundleId: legacy }, { team: 'OTHERTEAM' }, { invalidSignature: true }]) {
    const fixture = deviceFixture([], overrides);
    assert.throws(() => installIosDevice(options, fixture.run), /identity|signature/);
    assert.deepEqual(fixture.mutations(), []);
  }
});

test('stale or contradictory install intent cannot mutate the device', () => {
  for (const intent of [
    { replacingBundleId: 'missing.app' },
    { replacingBundleId: current, newApp: true },
    { newApp: true },
  ]) {
    const fixture = deviceFixture();
    assert.throws(() => installIosDevice({ ...options, ...intent }, fixture.run));
    assert.deepEqual(fixture.mutations(), []);
  }
});

test('Nessie Family installs and updates as its own app, reporting the artifact build', () => {
  const fresh = deviceFixture([current, legacy], { bundleId: family });
  const installed = installIosDevice(familyOptions, fresh.run);
  assert.equal(installed.action, 'new-install');
  assert.equal(installed.version, '0.1.3 (26)');
  assert.equal(fresh.mutations().at(-1).at(-1), family);
  const update = deviceFixture([current, family], { bundleId: family });
  assert.equal(installIosDevice({ ...familyOptions, replacingBundleId: family }, update.run).action, 'update');
  assert.equal(update.mutations().some(command => command.includes('uninstall')), false);
});

test('neither app can be installed over the other app\'s container', () => {
  const familyOverNessie = deviceFixture([current], { bundleId: family });
  assert.throws(() => installIosDevice({ ...familyOptions, replacingBundleId: current }, familyOverNessie.run),
    /cannot update.*separate app containers/);
  assert.deepEqual(familyOverNessie.mutations(), []);
  const nessieOverFamily = deviceFixture([family]);
  assert.throws(() => installIosDevice({ ...options, replacingBundleId: family }, nessieOverFamily.run),
    /cannot update.*separate app containers/);
  assert.deepEqual(nessieOverFamily.mutations(), []);
});

test('an artifact must be the app the caller named, signed as that app', () => {
  for (const [opts, overrides] of [
    [options, { bundleId: family }],
    [familyOptions, {}],
    [familyOptions, { bundleId: family, signedIdentifier: current }],
    [{ ...options, bundleId: 'works.nessie.other' }, { bundleId: 'works.nessie.other' }],
  ]) {
    const fixture = deviceFixture([], overrides);
    assert.throws(() => installIosDevice(opts, fixture.run), /identity|signature|knows/);
    assert.deepEqual(fixture.mutations(), []);
  }
});
