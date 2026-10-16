import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import test from 'node:test';

const root = process.cwd();
const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const guard = path.join(root, 'infrastructure/compose/credential-authority-guard.sh');
const flockAvailable = spawnSync(bash, ['-c', 'command -v flock'], { windowsHide: true }).status === 0;

test('UOA membership preflight refuses ambiguity before draining or migrating', () => {
  const redeploy = fs.readFileSync('infrastructure/compose/redeploy.sh', 'utf8');
  const preflightAt = redeploy.indexOf('Checking UOA membership data before any replica drain');
  const drainAt = redeploy.indexOf('Draining every API and worker replica');
  const migrationAt = redeploy.indexOf('pnpm --filter @nessie/api prisma:migrate:deploy');
  assert.ok(preflightAt >= 0 && preflightAt < drainAt && drainAt < migrationAt,
    'the preflight must precede both the compatibility drain and migrate deploy');
  const preflightBlock = redeploy.slice(preflightAt, drainAt);
  assert.match(preflightBlock, /if \[ -n "\$membership_preflight_output" \][\s\S]*?exit 1/,
    'reported ambiguity exits before control reaches the drain');
  assert.match(preflightBlock, /uoa-membership-deploy-preflight\.sql/,
    'deploy runs the baseline-compatible read-only preflight');
  assert.match(redeploy.slice(drainAt, migrationAt), /Applying database migrations/,
    'a passing preflight keeps the existing single migration deployment path');
});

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
    fs.copyFileSync(f.guard, path.join(f.state, 'credential-authority-guard.sh'));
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
    assert.equal(fs.readFileSync(path.join(f.state, 'compatibility-floor'), 'utf8'), '1\n');
  } finally {
    holder?.kill(); candidate?.kill();
    f.close();
  }
});

function writeLockPrelude(file, lock) {
  const redeploy = fs.readFileSync('infrastructure/compose/redeploy.sh', 'utf8');
  fs.writeFileSync(file, redeploy.slice(0, redeploy.indexOf('# Protected host authority'))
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
    fs.copyFileSync(f.guard, path.join(f.state, 'credential-authority-guard.sh'));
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
