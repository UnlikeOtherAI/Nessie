import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'

export const linuxDeploymentTools = process.platform === 'linux'
  && spawnSync('bash', ['-c', 'command -v flock && command -v rsync'], { stdio: 'ignore' }).status === 0

export function copyDeploymentModules(directory, lock, state) {
  mkdirSync(directory, { recursive: true })
  for (const name of readdirSync(resolve('infrastructure/compose'))) {
    if (!/\.(sh|mjs)$/.test(name)) continue
    const source = readFileSync(resolve('infrastructure/compose', name), 'utf8')
      .replaceAll('/var/lock/nessie-redeploy.lock', lock.replaceAll('\\', '/'))
      .replaceAll('/var/lib/nessie-deployment', state.replaceAll('\\', '/'))
    writeFileSync(join(directory, name), source, { mode: 0o700 })
  }
}

export function deploymentFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-deployment-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const state = join(directory, 'state'), bin = join(directory, 'bin'), policy = join(directory, 'policy')
  const release = join(directory, 'active'), compose = join(release, 'infrastructure/compose')
  const lock = join(directory, 'deployment.lock'), runtime = join(directory, 'runtime')
  for (const path of [state, bin, compose]) mkdirSync(path, { recursive: true })
  copyDeploymentModules(policy, lock, state)
  copyDeploymentModules(compose, lock, state)
  const activation = join(policy, 'activate-deployment.sh')
  writeFileSync(activation, readFileSync(activation, 'utf8').replace('release=/srv/nessie', `release="${release}"`))
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH, TEST_DIRECTORY: directory,
    TEST_RUNTIME: runtime, TEST_LOCK: lock, TEST_POLICY: policy }
  delete env._NESSIE_DEPLOY_LOCK_INHERITED
  // The tests own a synthetic runtime inventory, never the host's Docker daemon.
  writeFileSync(join(bin, 'docker'), `#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  ps) echo synthetic-container ;;
  inspect)
    if [[ "$3" = '{{.Config.Image}}' ]]; then echo "ghcr.io/test/nessie-app:$(head -n 1 "$TEST_RUNTIME")";
    else tail -n 1 "$TEST_RUNTIME"; fi ;;
  login) cat >/dev/null ;;
  *) echo 'Unexpected synthetic docker operation' >&2; exit 91 ;;
esac
`, { mode: 0o700 })
  // Authority semantics have their own real-guard suite. This boundary fixture
  // requires the same source capability and can force rejection before sync.
  writeFileSync(join(state, 'credential-authority-guard-v2.sh'), `#!/usr/bin/env bash
set -euo pipefail
[ "$1" = check-source ]
[ ! -e "$TEST_DIRECTORY/reject-authority" ]
read -r capability
[ "$capability" = 2 ]
`, { mode: 0o700 })
  writeFileSync(join(bin, 'flock'), `#!/usr/bin/env bash
touch "$TEST_DIRECTORY/lock-attempt"
exec /usr/bin/flock "$@"
`, { mode: 0o700 })
  const run = (file, args = [], input = '', extraEnv = {}) => spawnSync('bash', [file, ...args], {
    env: { ...env, ...extraEnv }, input, encoding: 'utf8', timeout: 10_000,
  })
  const readLive = () => run(join(policy, 'deployment-lock.sh'), ['bash', '-c',
    'source "$TEST_POLICY/deployment-state.sh"; read_live_deployment'])
  const setLive = (sha, source = sha) => {
    writeFileSync(runtime, `${sha}\n${source}\n`)
    writeFileSync(join(state, 'live-revision'), `v1 ${sha} ${source}\n`)
  }
  const stage = (sha, source = sha) => {
    const path = join(directory, 'ready-' + sha)
    const stagedCompose = join(path, 'source/infrastructure/compose')
    cpSync(compose, stagedCompose, { recursive: true })
    writeFileSync(join(path, 'source/.deployment-revision'), sha + '\n')
    writeFileSync(join(path, 'source/source-version'), sha + '\n')
    writeFileSync(join(stagedCompose, 'deployment-compatibility'), '2\n')
    writeFileSync(join(stagedCompose, 'deployment-lock-protocol'), '1\n')
    // The transaction calls a release's supported redeploy entrypoint. Here
    // that external activation boundary exposes barriers and controlled failure.
    writeFileSync(join(stagedCompose, 'redeploy.sh'), `#!/usr/bin/env bash
set -euo pipefail
bash "$TEST_POLICY/deployment-lock.sh" true
touch "$TEST_DIRECTORY/activation-entered"
while [ -e "$TEST_DIRECTORY/hold-activation" ]; do sleep 0.02; done
printf '%s\\n%s\\n' "$NESSIE_IMAGE_TAG" "$NESSIE_DEPLOY_SOURCE_SHA" > "$TEST_RUNTIME"
if [ -e "$TEST_DIRECTORY/fail-activation" ]; then exit 73; fi
`, { mode: 0o700 })
    return { path, args: (mode, expected) => [path, mode, expected, sha, source, 'ghcr.io/test/nessie'] }
  }
  return { directory, state, bin, policy, release, compose, lock, runtime, env, activation, run, readLive, setLive, stage }
}

export function syntheticCredentials() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return JSON.stringify({
    LEDGER_PROXY_TOKEN: 'lk_' + 'l'.repeat(32),
    UOA_BILLING_APP_KEY_NESSIE: 'uoa_app_' + 'u'.repeat(32),
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify({ ...privateKey.export({ format: 'jwk' }),
      kid: 'deployment-fixture', alg: 'RS256', use: 'sig' }),
    DEEPSIGNAL_MCP_APP_KEY: 'dsk_' + 'd'.repeat(32), NESSIE_REMEMBER_SECRET: 'm'.repeat(32),
    DEEPWATER_EVENTS_SECRET: '', NESSIE_SERVER_SENTRY_DSN: '', NESSIE_BOARD_GITHUB_CLIENT_ID: 'synthetic-client',
    NESSIE_BOARD_GITHUB_CLIENT_SECRET: 'b'.repeat(32), NESSIE_COMPANIES_HOUSE_API_KEY: '',
    REGISTRY_USER: 'synthetic', REGISTRY_TOKEN: 'synthetic-registry-token',
  })
}

export function start(command, args, options) {
  const child = spawn(command, args, options)
  let stdout = '', stderr = ''
  child.stdout?.on('data', value => { stdout += value })
  child.stderr?.on('data', value => { stderr += value })
  const done = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', status => resolve({ status, stdout, stderr }))
  })
  return { child, done }
}

export async function waitForFile(file) {
  const { existsSync } = await import('node:fs')
  const deadline = Date.now() + 10_000
  while (!existsSync(file)) {
    if (Date.now() >= deadline) throw new Error(`Fixture barrier not reached: ${file}`)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}
