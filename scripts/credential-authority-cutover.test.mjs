import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import test from 'node:test';

const root = process.cwd();
const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const guard = path.join(root, 'infrastructure/compose/credential-authority-guard.sh');
const flockAvailable = spawnSync(bash, ['-c', 'command -v flock'], { windowsHide: true }).status === 0;

function fixture() {
  const dir = fs.mkdtempSync(path.join(root, '.credential-cutover-test-'));
  const state = path.join(dir, 'state');
  const bin = path.join(dir, 'bin');
  const proc = path.join(dir, 'proc');
  fs.mkdirSync(state); fs.mkdirSync(bin); fs.mkdirSync(proc);
  const isolatedGuard = path.join(dir, 'credential-authority-guard.sh');
  // The unit fixture controls its own process inventory, never host dev loops.
  fs.writeFileSync(isolatedGuard, fs.readFileSync(guard, 'utf8')
    .replace('STATE_DIR=/var/lib/nessie-deployment', `STATE_DIR="${state.replaceAll('\\', '/')}"`)
    .replace('/proc/[0-9]*', `"${proc.replaceAll('\\', '/')}"/[0-9]*`));
  // Paused old refresh and pending-confirm holders are inert until stopped.
  // A separately launched poller uses a vault config, not a Compose label.
  for (const id of ['refresh', 'confirm', 'poller']) {
    fs.writeFileSync(path.join(state, `${id}.running`), 'true');
    fs.writeFileSync(path.join(state, `${id}.restart`), 'always');
  }
  fs.writeFileSync(path.join(bin, 'docker'), `#!/usr/bin/env bash
set -eu
case "$1 $2" in
  'image inspect')
    if [[ "$*" = *works.nessie.uoa-authority* ]]; then printf '%s\\n' "\${TEST_UOA_IMAGE_VERSION:-1}";
    else printf '%s\\n' "\${TEST_IMAGE_VERSION:-1}"; fi ;;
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
    TEST_STATE: state };
  const run = (args, options = {}) => spawnSync(bash, [isolatedGuard, ...args], {
    encoding: 'utf8', env: { ...env, ...options.env }, input: options.input, windowsHide: true,
  });
  return { dir, bin, env, state, proc, guard: isolatedGuard, run,
    close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('paused refresh/confirm and separately launched poller stop before retirement; floor survives failed release', () => {
  const f = fixture();
  try {
    assert.equal(f.run(['stop-proof']).status, 1, 'no mutation before durable floor');
    assert.equal(f.run(['arm', 'verified-image']).status, 0);
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '2\n');
    assert.equal(f.run(['stop-proof']).status, 0);
    for (const id of ['refresh', 'confirm', 'poller']) {
      assert.equal(fs.readFileSync(path.join(f.state, `${id}.running`), 'utf8').trim(), 'false');
      assert.equal(fs.readFileSync(path.join(f.state, `${id}.restart`), 'utf8').trim(), 'no');
    }
    // Release replacement/failure cannot lower or replace the host floor.
    assert.equal(f.run(['check-source'], { input: '0\n' }).status, 1);
    assert.equal(f.run(['check-image', 'old-backup'], { env: { TEST_IMAGE_VERSION: '0' } }).status, 1);
    assert.equal(f.run(['check-source'], { input: '1\n' }).status, 1);
    assert.equal(f.run(['check-source'], { input: '2\n' }).status, 0);
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '2\n');
  } finally { f.close(); }
});

test('a surviving poller prevents migration even after all ordinary API containers stop', () => {
  const f = fixture();
  try {
    assert.equal(f.run(['arm', 'verified-image']).status, 0);
    const result = f.run(['stop-proof'], { env: { TEST_SURVIVOR: '1' } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /survived stop/);
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '2\n');
  } finally { f.close(); }
});

test('UOA cutover upgrades floor one without admitting old mirror images or lowering the floor', () => {
  const f = fixture();
  try {
    const floor = path.join(f.state, 'compatibility-floor');
    fs.writeFileSync(floor, '1\n');
    assert.equal(f.run(['check-source'], { input: '1\n' }).status, 0);
    assert.equal(f.run(['check-source'], { input: '2\n' }).status, 0);
    const legacyImage = { env: { TEST_UOA_IMAGE_VERSION: '0' } };
    assert.equal(f.run(['arm', 'old-mirror-writer'], legacyImage).status, 1);
    assert.equal(fs.readFileSync(floor, 'utf8'), '1\n');
    assert.equal(f.run(['arm', 'verified-uoa-authority']).status, 0);
    assert.equal(f.run(['check-source'], { input: '1\n' }).status, 1);
    assert.equal(f.run(['check-image', 'old-mirror-writer'], legacyImage).status, 1);
    assert.equal(f.run(['arm', 'old-mirror-writer'], legacyImage).status, 1);
    assert.equal(fs.readFileSync(floor, 'utf8'), '2\n');
    assert.equal(f.run(['check-image', 'verified-uoa-authority']).status, 0);
    fs.writeFileSync(floor, '3\n');
    assert.equal(f.run(['check-source'], { input: '2\n' }).status, 1);
  } finally { f.close(); }
});

for (const initialFloor of ['1', '2', '3']) test('protected helper installation preserves old policy at floor ' + initialFloor, () => {
  const f = fixture();
  try {
    const release = path.join(f.dir, 'release');
    const sources = path.join(release, 'infrastructure/compose');
    fs.mkdirSync(sources, { recursive: true });
    fs.copyFileSync(f.guard, path.join(sources, 'credential-authority-guard.sh'));
    fs.writeFileSync(path.join(sources, 'promote-compatible.sh'), '# verified protected launcher\n');
    fs.writeFileSync(path.join(sources, 'deployment-compatibility'), '2\n');
    fs.writeFileSync(path.join(f.state, 'compatibility-floor'), initialFloor + '\n');
    const old = path.join(f.state, 'credential-authority-guard.sh');
    fs.writeFileSync(old, '# original protected version-one helper\n');
    const before = fs.readFileSync(old, 'utf8');
    const bootstrap = path.join(f.dir, 'bootstrap.sh');
    fs.writeFileSync(bootstrap, 'set -euo pipefail\n' +
      fs.readFileSync('infrastructure/compose/credential-authority-cutover.sh', 'utf8')
        .replaceAll('/var/lib/nessie-deployment', f.state.replaceAll('\\', '/')) +
      '\nprepare_credential_authority_cutover\n');
    const result = spawnSync(bash, [bootstrap], { cwd: release, encoding: 'utf8', env: f.env, windowsHide: true });
    assert.equal(result.status, initialFloor === '1' ? 0 : 1, result.stderr);
    assert.equal(fs.readFileSync(old, 'utf8'), before);
    assert.equal(fs.existsSync(path.join(f.state, 'credential-authority-guard-v2.sh')), initialFloor === '1');
    assert.equal(fs.existsSync(path.join(f.state, 'promote-compatible-v2.sh')), initialFloor === '1');
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), initialFloor + '\n');
  } finally { f.close(); }
});

test('trusted workflow installs versioned helpers over SSH without replacing existing policy', { skip: !flockAvailable }, () => {
  const f = fixture();
  try {
    const policy = path.join(f.dir, '.deployment-policy/infrastructure/compose');
    fs.mkdirSync(policy, { recursive: true });
    fs.copyFileSync(f.guard, path.join(policy, 'credential-authority-guard.sh'));
    fs.writeFileSync(path.join(policy, 'promote-compatible.sh'), '# trusted launcher bytes\n');
    fs.writeFileSync(path.join(f.state, 'compatibility-floor'), '1\n');
    const old = path.join(f.state, 'credential-authority-guard.sh');
    fs.writeFileSync(old, '# original protected helper\n');
    fs.writeFileSync(path.join(f.bin, 'ssh'), [
      '#!/usr/bin/env bash', 'set -euo pipefail',
      'remote_command="${!#}"', 'exec bash -c "$remote_command"', '',
    ].join('\n'), { mode: 0o700 });
    const workflow = fs.readFileSync('.github/workflows/deploy.yml', 'utf8');
    const section = workflow.split('      - name: Install persistent promotion guard once\n')[1]
      .split('\n      - name: Stage the verified source')[0].split('        run: |\n')[1];
    const block = section.split('\n').map(line => line.startsWith('          ') ? line.slice(10) : line).join('\n')
      .replaceAll('/var/lib/nessie-deployment', f.state.replaceAll('\\', '/'))
      .replaceAll('/var/lock/nessie-redeploy.lock', path.join(f.dir, 'deploy.lock').replaceAll('\\', '/'));
    const script = path.join(f.dir, 'workflow-install.sh');
    fs.writeFileSync(script, 'set -euo pipefail\n' + block);
    const run = () => spawnSync(bash, [script], { cwd: f.dir, encoding: 'utf8',
      env: { ...f.env, RUNNER_TEMP: f.dir, DEPLOY_USER: 'fixture', DEPLOY_HOST: 'fixture' } });
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    const installed = path.join(f.state, 'credential-authority-guard-v2.sh');
    assert.equal(fs.readFileSync(installed, 'utf8'), fs.readFileSync(f.guard, 'utf8'));
    assert.equal(fs.readFileSync(old, 'utf8'), '# original protected helper\n');
    fs.writeFileSync(path.join(policy, 'credential-authority-guard.sh'), '# other candidate cannot overwrite it\n');
    fs.writeFileSync(path.join(f.state, 'compatibility-floor'), '2\n');
    assert.equal(run().status, 0);
    assert.equal(fs.readFileSync(installed, 'utf8'), fs.readFileSync(f.guard, 'utf8'));
    fs.unlinkSync(installed);
    assert.equal(run().status, 1, 'missing floor-two guard must fail before candidate installation');
    assert.equal(fs.existsSync(installed), false);
  } finally { f.close(); }
});

for (const pending of [true, false]) test('UOA deployment proves holders stopped after completed Codex retirement: ' + pending, () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.state, 'compatibility-floor'), pending ? '2\n' : '1\n');
    const block = fs.readFileSync('infrastructure/compose/credential-authority-cutover.sh', 'utf8');
    const file = path.join(f.dir, 'cutover.sh');
    fs.writeFileSync(file, `set -euo pipefail
DEPLOYMENT_STATE_DIR="$TEST_STATE"
COMPATIBILITY_GUARD="$TEST_GUARD"
APP_IMAGE=verified-uoa-authority
migration_history_exists=t
incompatible_pending=f
fixture_compose() {
  case "$*" in
    *20261013120000_retire_server_codex*) echo f ;;
    *20261018080000_capture_deepwater_run_authority*) echo "$TEST_UOA_PENDING" ;;
    *) exit 9 ;;
  esac
}
COMPOSE=fixture_compose
${block}
enforce_credential_authority_cutover
[ "$incompatible_pending" = t ]
`);
    const run = env => spawnSync(bash, [file], { encoding: 'utf8', windowsHide: true,
      env: { ...f.env, TEST_GUARD: f.guard, TEST_UOA_PENDING: pending ? 't' : 'f', ...env } });
    const failed = run({ TEST_SURVIVOR: '1' });
    assert.equal(failed.status, 1, 'surviving holder must stop a first or partial UOA cutover');
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '2\n');
    assert.equal(fs.existsSync(path.join(f.state, 'uoa-holder-stop-complete')), false);
    // Even a completed schema must retry a failed holder proof. The floor
    // alone cannot establish that the first non-rolling stop succeeded.
    const result = run({});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(f.state, 'uoa-holder-stop-complete'), 'utf8'), '2\n');
    for (const id of ['refresh', 'confirm', 'poller']) {
      assert.equal(fs.readFileSync(path.join(f.state, `${id}.running`), 'utf8').trim(), 'false');
      assert.equal(fs.readFileSync(path.join(f.state, `${id}.restart`), 'utf8').trim(), 'no');
    }
  } finally { f.close(); }
});

test('a standalone token-capable host poller prevents stop proof even outside a Nessie-named checkout', () => {
  const f = fixture();
  try {
    const processDir = path.join(f.proc, '100');
    fs.mkdirSync(processDir);
    fs.writeFileSync(path.join(processDir, 'comm'), 'node\n');
    fs.writeFileSync(path.join(processDir, 'cmdline'), 'node\0custom-poller.js\0');
    fs.writeFileSync(path.join(processDir, 'environ'), 'NESSIE_SUBSCRIPTION_VAULT_PROJECT_ID=test-only\0');
    assert.equal(f.run(['arm', 'verified-image']).status, 0);
    const result = f.run(['stop-proof']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unmanaged Nessie credential runtime/);
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '2\n');
  } finally { f.close(); }
});

test('deployment orders durable guard before mutation, reconciliation before admission, and guards historical source before rsync', () => {
  const deploy = fs.readFileSync('infrastructure/compose/redeploy.sh', 'utf8');
  const cutover = fs.readFileSync('infrastructure/compose/credential-authority-cutover.sh', 'utf8');
  assert.ok(cutover.indexOf('"$COMPATIBILITY_GUARD" arm') < cutover.indexOf('"$COMPATIBILITY_GUARD" stop-proof'));
  assert.ok(deploy.indexOf('enforce_credential_authority_cutover') < deploy.indexOf('echo "==> Applying database migrations"'));
  assert.ok(deploy.indexOf('pnpm --filter @nessie/api reconcile') < deploy.indexOf('rollout nessie-api 240'));
  const workflow = fs.readFileSync('.github/workflows/deploy.yml', 'utf8');
  assert.ok(workflow.includes('activate-deployment.sh'));
  const activation = fs.readFileSync('infrastructure/compose/activate-deployment.sh', 'utf8');
  assert.ok(activation.indexOf('check-source') < activation.indexOf('rsync -a'));
  assert.ok(activation.indexOf('acquire_deployment_lock') < activation.indexOf('check-source'));
  const launcher = fs.readFileSync('infrastructure/compose/promote-compatible.sh', 'utf8');
  assert.ok(launcher.indexOf('check-source') < launcher.indexOf('bash "$release/infrastructure/compose/redeploy.sh"'));
  assert.ok(launcher.indexOf('check-image') < launcher.indexOf('bash "$release/infrastructure/compose/redeploy.sh"'));
});

const waitFile = async (file) => {
  const deadline = Date.now() + 10_000;
  while (!fs.existsSync(file)) {
    if (Date.now() > deadline) throw new Error('Cutover fixture barrier did not arrive');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const completed = (child) => new Promise((resolve, reject) => {
  let stderr = '';
  child.stderr.on('data', (data) => { stderr += data; });
  child.once('error', reject);
  child.once('exit', (status) => resolve({ status, stderr }));
});

test('persistent launcher waiting behind first cutover rechecks new floor before dispatching obsolete release script', {
  skip: !flockAvailable,
}, async () => {
  const f = fixture();
  const lock = path.join(f.dir, 'deployment.lock').replaceAll('\\', '/');
  const locked = path.join(f.dir, 'locked');
  const attempted = path.join(f.dir, 'attempted');
  const release = path.join(f.dir, 'release');
  const old = path.join(f.dir, 'old-source');
  const launched = path.join(f.dir, 'obsolete-script-launched');
  let holder, candidate;
  try {
    const launcher = path.join(f.dir, 'promote-compatible.sh');
    fs.writeFileSync(launcher, fs.readFileSync('infrastructure/compose/promote-compatible.sh', 'utf8')
      .replaceAll('/var/lib/nessie-deployment', f.state).replaceAll('/var/lock/nessie-redeploy.lock', lock));
    fs.copyFileSync(f.guard, path.join(f.state, 'credential-authority-guard-v2.sh'));
    fs.mkdirSync(path.join(old, 'infrastructure/compose'), { recursive: true });
    fs.writeFileSync(path.join(old, 'infrastructure/compose/redeploy.sh'), `echo launched > "${launched}"\n`);
    fs.writeFileSync(path.join(f.bin, 'flock'), '#!/usr/bin/env bash\necho attempted > "$TEST_LOCK_ATTEMPT"\nexec /usr/bin/flock "$@"\n', { mode: 0o700 });
    holder = spawn(bash, ['-c', `exec 9>"${lock}"; /usr/bin/flock 9; echo locked > "${locked}";
      while [ ! -f "${release}" ]; do sleep 0.02; done;
      bash "${f.guard}" arm verified-image`], { env: f.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const holderDone = completed(holder);
    await waitFile(locked);
    candidate = spawn(bash, [launcher, old], { env: { ...f.env, TEST_LOCK_ATTEMPT: attempted },
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const candidateDone = completed(candidate);
    await waitFile(attempted);
    assert.equal(fs.existsSync(launched), false);
    fs.writeFileSync(release, 'release');
    assert.equal((await holderDone).status, 0);
    const result = await candidateDone;
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Rollback refused/);
    assert.equal(fs.existsSync(launched), false, 'obsolete script must never open authority after cutover');
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '2\n');
  } finally {
    holder?.kill(); candidate?.kill();
    f.close();
  }
});

function writeLockPrelude(file, lock) {
  const redeploy = fs.readFileSync('infrastructure/compose/redeploy.sh', 'utf8');
  const directory = path.dirname(file);
  fs.writeFileSync(path.join(directory, 'deployment-lock.sh'),
    fs.readFileSync('infrastructure/compose/deployment-lock.sh', 'utf8')
      .replaceAll('/var/lock/nessie-redeploy.lock', lock));
  fs.writeFileSync(file, redeploy.slice(0, redeploy.indexOf('source infrastructure/compose/deployment-state.sh'))
    .replaceAll('/var/lock/nessie-redeploy.lock', lock));
}

for (const alias of [false, true]) test('compatible launcher retains its held lock: ' + (alias ? 'symlinked directory' : 'direct path'), {
  skip: !flockAvailable,
}, () => {
  const f = fixture();
  try {
    const realDirectory = path.join(f.dir, 'run-lock');
    const aliasDirectory = path.join(f.dir, 'var-lock');
    fs.mkdirSync(realDirectory);
    if (alias) fs.symlinkSync(realDirectory, aliasDirectory, 'dir');
    const lock = path.join(alias ? aliasDirectory : realDirectory, 'deployment.lock').replaceAll('\\', '/');
    const launcher = path.join(f.dir, 'promote-compatible.sh');
    fs.writeFileSync(launcher, fs.readFileSync('infrastructure/compose/promote-compatible.sh', 'utf8')
      .replaceAll('/var/lib/nessie-deployment', f.state).replaceAll('/var/lock/nessie-redeploy.lock', lock));
    fs.copyFileSync(f.guard, path.join(f.state, 'credential-authority-guard-v2.sh'));
    const source = path.join(f.dir, 'compatible-source/infrastructure/compose');
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, 'deployment-compatibility'), '1\n');
    fs.writeFileSync(path.join(source, 'deployment-lock-protocol'), '1\n');
    writeLockPrelude(path.join(source, 'redeploy.sh'), lock);
    const result = spawnSync(bash, [launcher, path.join(f.dir, 'compatible-source')], {
      env: f.env, encoding: 'utf8', windowsHide: true, timeout: 10_000,
    });
    assert.equal(result.status, 0, result.stderr);
  } finally { f.close(); }
});

for (const invalid of ['missing', 'different', 'replaced', 'competing']) test('inherited lock refuses a ' + invalid + ' descriptor', {
  skip: !flockAvailable,
}, () => {
  const f = fixture();
  try {
    const source = path.join(f.dir, 'source/infrastructure/compose');
    fs.mkdirSync(source, { recursive: true });
    const lock = path.join(f.dir, 'deployment.lock');
    const file = path.join(source, 'redeploy.sh');
    writeLockPrelude(file, lock);
    const effect = path.join(f.dir, 'dispatched');
    fs.appendFileSync(file, `echo dispatched > "${effect}"\n`);
    const descriptor = invalid === 'missing' ? 'exec 9>&-' : invalid === 'different'
      ? `exec 9>"${lock}.other"; flock 9`
      : invalid === 'competing' ? `exec 8>"${lock}"; flock 8; exec 9>"${lock}"`
      : `exec 9>"${lock}"; flock 9; mv "${lock}" "${lock}.old"; touch "${lock}"`;
    const result = spawnSync(bash, ['-c', `${descriptor}; _NESSIE_DEPLOY_LOCK_INHERITED=1 bash "${file}"`], {
      env: f.env, encoding: 'utf8', windowsHide: true, timeout: 10_000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Invalid inherited deployment lock/);
    assert.equal(fs.existsSync(effect), false, 'invalid descriptor must refuse before any deployment effect');
  } finally { f.close(); }
});
