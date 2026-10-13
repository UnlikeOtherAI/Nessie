import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = process.cwd();
const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const guard = path.join(root, 'infrastructure/compose/credential-authority-guard.sh');

function fixture() {
  const dir = fs.mkdtempSync(path.join(root, '.credential-cutover-test-'));
  const state = path.join(dir, 'state');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(state); fs.mkdirSync(bin);
  // Paused old refresh and pending-confirm holders are inert until stopped.
  // A separately launched poller uses a vault config, not a Compose label.
  for (const id of ['refresh', 'confirm', 'poller']) {
    fs.writeFileSync(path.join(state, `${id}.running`), 'true');
    fs.writeFileSync(path.join(state, `${id}.restart`), 'always');
  }
  fs.writeFileSync(path.join(bin, 'docker'), `#!/usr/bin/env bash
set -eu
case "$1 $2" in
  'image inspect') printf '%s\\n' "\${TEST_IMAGE_VERSION:-1}" ;;
  'ps -aq') printf 'refresh\\nconfirm\\npoller\\n' ;;
  'inspect -f')
    id="$4"
    case "$3" in
      *Config.Image*) echo custom-worker:old ;;
      *compose.service*) if [ "$id" != poller ]; then echo nessie-api; else echo '<no value>'; fi ;;
      *compose.project*) echo legacy-nessie-replica ;;
      *credential-runtime*) echo '<no value>' ;;
      *Config.Env*) if [ "$id" = poller ]; then echo NESSIE_SUBSCRIPTION_VAULT_PROJECT_ID=test-only; fi ;;
      *State.Running*) cat "$TEST_STATE/$id.running" ;;
      *RestartPolicy*) cat "$TEST_STATE/$id.restart" ;;
      *) exit 9 ;;
    esac ;;
  'update --restart=no') echo no > "$TEST_STATE/$3.restart" ;;
  'stop '*)
    if [ "$2" = poller ] && [ "\${TEST_SURVIVOR:-0}" = 1 ]; then exit 0; fi
    echo false > "$TEST_STATE/$2.running" ;;
  *) exit 10 ;;
esac
`, { mode: 0o700 });
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    NESSIE_DEPLOYMENT_STATE_DIR: state, TEST_STATE: state };
  const run = (args, options = {}) => spawnSync(bash, [guard, ...args], {
    encoding: 'utf8', env: { ...env, ...options.env }, input: options.input, windowsHide: true,
  });
  return { state, run, close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('paused refresh/confirm and separately launched poller stop before retirement; floor survives failed release', () => {
  const f = fixture();
  try {
    assert.equal(f.run(['stop-proof']).status, 1, 'no mutation before durable floor');
    assert.equal(f.run(['arm', 'verified-image']).status, 0);
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '1\n');
    assert.equal(f.run(['stop-proof']).status, 0);
    for (const id of ['refresh', 'confirm', 'poller']) {
      assert.equal(fs.readFileSync(path.join(f.state, `${id}.running`), 'utf8').trim(), 'false');
      assert.equal(fs.readFileSync(path.join(f.state, `${id}.restart`), 'utf8').trim(), 'no');
    }
    // Release replacement/failure cannot lower or replace the host floor.
    assert.equal(f.run(['check-source'], { input: '0\n' }).status, 1);
    assert.equal(f.run(['check-image', 'old-backup'], { env: { TEST_IMAGE_VERSION: '0' } }).status, 1);
    assert.equal(f.run(['check-source'], { input: '1\n' }).status, 0);
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '1\n');
  } finally { f.close(); }
});

test('a surviving poller prevents migration even after all ordinary API containers stop', () => {
  const f = fixture();
  try {
    assert.equal(f.run(['arm', 'verified-image']).status, 0);
    const result = f.run(['stop-proof'], { env: { TEST_SURVIVOR: '1' } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /survived stop/);
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '1\n');
  } finally { f.close(); }
});

test('deployment orders durable guard before mutation, reconciliation before admission, and guards historical source before rsync', () => {
  const deploy = fs.readFileSync('infrastructure/compose/redeploy.sh', 'utf8');
  assert.ok(deploy.indexOf('"$COMPATIBILITY_GUARD" arm') < deploy.indexOf('"$COMPATIBILITY_GUARD" stop-proof'));
  assert.ok(deploy.indexOf('"$COMPATIBILITY_GUARD" stop-proof') < deploy.indexOf('echo "==> Applying database migrations"'));
  assert.ok(deploy.indexOf('pnpm --filter @nessie/api reconcile') < deploy.indexOf('rollout nessie-api 240'));
  const workflow = fs.readFileSync('.github/workflows/deploy.yml', 'utf8');
  assert.ok(workflow.indexOf('Enforce persistent host compatibility floor') < workflow.indexOf('Sync source to host'));
  const launcher = fs.readFileSync('infrastructure/compose/promote-compatible.sh', 'utf8');
  assert.ok(launcher.indexOf('check-source') < launcher.indexOf('bash "$release/infrastructure/compose/redeploy.sh"'));
  assert.ok(launcher.indexOf('check-image') < launcher.indexOf('bash "$release/infrastructure/compose/redeploy.sh"'));
});
