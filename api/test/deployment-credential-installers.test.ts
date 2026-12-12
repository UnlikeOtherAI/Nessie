import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const installerSource = new URL(
  '../../infrastructure/compose/set-ledger-app-key.sh',
  import.meta.url,
)
const deepSignalInstallerSource = new URL(
  '../../infrastructure/compose/set-deepsignal-app-key.sh',
  import.meta.url,
)
const uoaBillingInstallerSource = new URL(
  '../../infrastructure/compose/set-uoa-billing-credentials.sh',
  import.meta.url,
)
const uoaBillingValidatorSource = fileURLToPath(new URL(
  '../../infrastructure/compose/validate-uoa-billing-credentials.mjs',
  import.meta.url,
))
const workflowSource = new URL(
  '../../.github/workflows/deploy.yml',
  import.meta.url,
)

const appKey = `lk_${'n'.repeat(32)}`
const deepSignalAppKey = `dsk_${'s'.repeat(32)}`
const uoaBillingAppKey = `uoa_app_${'b'.repeat(32)}`
const uoaBrowserRuntimeKey = `uoa_app_${'r'.repeat(32)}`
const { privateKey: uoaBillingTestPrivateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
})
const uoaBillingActorKey = JSON.stringify({
  ...uoaBillingTestPrivateKey.export({ format: 'jwk' }),
  kid: 'nessie-billing-test',
  alg: 'RS256',
  use: 'sig',
})

const makeInstallerFixture = (
  initialEnv = '',
  source = installerSource,
) => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-ledger-key-'))
  const installer = join(directory, 'set-ledger-app-key.sh')
  const envFile = join(directory, '.env')
  cpSync(source, installer)
  execFileSync('chmod', ['700', installer])
  if (initialEnv) {
    execFileSync('bash', ['-c', 'umask 077; printf %s \"$1\" > .env', '_', initialEnv], {
      cwd: directory,
    })
  }
  return { directory, envFile, installer }
}

const runInstaller = (
  installer: string,
  appKeyInput: string,
  env: NodeJS.ProcessEnv = process.env,
) =>
  spawnSync('bash', [installer], {
    encoding: 'utf8',
    env,
    input: `${appKeyInput}\n`,
  })

const runUoaBillingValidator = (
  appKeyInput: string,
  actorKeyInput: string,
  browserKeyInput = uoaBrowserRuntimeKey,
) => spawnSync(process.execPath, [uoaBillingValidatorSource], {
  encoding: 'utf8',
  env: {
    ...process.env,
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: actorKeyInput,
    UOA_BILLING_APP_KEY_NESSIE: appKeyInput,
    UOA_BROWSER_RUNTIME_APP_KEY_NESSIE: browserKeyInput,
  },
})

// NTFS does not expose Unix owner-only permission bits through Node's stat.
// The installers still run chmod under Git Bash; assert the directive on
// Windows and the resulting mode wherever the filesystem supports it.
const assertPrivateEnvFile = (fixture: { envFile: string; installer: string }): void => {
  if (process.platform === 'win32') {
    assert.match(readFileSync(fixture.installer, 'utf8'), /\bchmod 600\b/u)
    return
  }
  assert.equal(statSync(fixture.envFile).mode & 0o777, 0o600)
}

test('Ledger installer pins active routes and retires the old reader key', () => {
  const fixture = makeInstallerFixture([
    'PRESERVE_ME=yes',
    'LEDGER_PROXY_TOKEN=lk_obsolete_proxy_key_value',
    'NESSIE_MODEL_API_KEY=lk_obsolete_model_key_value',
    `LEDGER_BILLING_READ_APP_KEY_NESSIE=lk_${'r'.repeat(32)}`,
    '',
  ].join('\n'))

  const result = runInstaller(fixture.installer, appKey)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(
    readFileSync(fixture.envFile, 'utf8'),
    [
      'PRESERVE_ME=yes',
      `LEDGER_PROXY_TOKEN=${appKey}`,
      `NESSIE_MODEL_API_KEY=${appKey}`,
      '',
    ].join('\n'),
  )
  assertPrivateEnvFile(fixture)
})

test('Ledger installer rejects malformed or cross-principal key reuse', () => {
  const malformed = makeInstallerFixture()
  const malformedResult = runInstaller(malformed.installer, 'not-a-ledger-key')
  assert.notEqual(malformedResult.status, 0)
  assert.doesNotMatch(malformedResult.stderr, /not-a-ledger-key/u)

  const reusedValues = [
    {
      env: `LEDGER_BILLING_READ_APP_KEY_NESSIE=${appKey}`,
      name: 'LEDGER_BILLING_READ_APP_KEY_NESSIE',
    },
    {
      env: `DEEPSIGNAL_MCP_APP_KEY='${appKey}'\n`,
      name: 'DEEPSIGNAL_MCP_APP_KEY',
    },
    {
      env: `UOA_CLIENT_SECRET="${appKey}"\n`,
      name: 'UOA_CLIENT_SECRET',
    },
    {
      env: `LEDGER_BILLING_READ_APP_KEY_NESSIE=${appKey} # reader\n`,
      name: 'LEDGER_BILLING_READ_APP_KEY_NESSIE',
    },
    {
      env: `DEEPSIGNAL_MCP_APP_KEY='${appKey}' # connector\n`,
      name: 'DEEPSIGNAL_MCP_APP_KEY',
    },
  ]

  for (const reusedValue of reusedValues) {
    const reused = makeInstallerFixture(reusedValue.env)
    const reusedResult = runInstaller(reused.installer, appKey)
    assert.notEqual(reusedResult.status, 0)
    assert.match(reusedResult.stderr, new RegExp(reusedValue.name, 'u'))
    assert.doesNotMatch(reusedResult.stderr, new RegExp(appKey, 'u'))
  }
})

test('credential installers preserve an unterminated unrelated setting', () => {
  const cases = [
    {
      source: installerSource,
      key: appKey,
      expected: [
        'PRESERVE_ME=yes',
        `LEDGER_PROXY_TOKEN=${appKey}`,
        `NESSIE_MODEL_API_KEY=${appKey}`,
        '',
      ].join('\n'),
    },
    {
      source: deepSignalInstallerSource,
      key: deepSignalAppKey,
      expected: [
        'PRESERVE_ME=yes',
        `DEEPSIGNAL_MCP_APP_KEY=${deepSignalAppKey}`,
        '',
      ].join('\n'),
    },
  ]

  for (const installerCase of cases) {
    const fixture = makeInstallerFixture(
      'PRESERVE_ME=yes',
      installerCase.source,
    )
    const result = runInstaller(fixture.installer, installerCase.key)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(
      readFileSync(fixture.envFile, 'utf8'),
      installerCase.expected,
    )
  }
})

test('UOA billing installer atomically installs independent billing, actor and browser credentials', () => {
  const fixture = makeInstallerFixture(
    'PRESERVE_ME=yes',
    uoaBillingInstallerSource,
  )
  const nodeBlockerDirectory = mkdtempSync(
    join(tmpdir(), 'nessie-no-host-node-'),
  )
  const nodeBlocker = join(nodeBlockerDirectory, 'node')
  writeFileSync(nodeBlocker, '#!/usr/bin/env bash\nexit 97\n')
  execFileSync('chmod', ['700', nodeBlocker])
  const result = runInstaller(
    fixture.installer,
    `${uoaBillingAppKey}\n${uoaBillingActorKey}\n${uoaBrowserRuntimeKey}`,
    {
      ...process.env,
      PATH: `${nodeBlockerDirectory}:${process.env.PATH ?? ''}`,
    },
  )

  assert.equal(result.status, 0, result.stderr)
  assert.equal(
    readFileSync(fixture.envFile, 'utf8'),
    [
      'PRESERVE_ME=yes',
      `UOA_BILLING_APP_KEY_NESSIE=${uoaBillingAppKey}`,
      `UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE=${uoaBillingActorKey}`,
      `UOA_BROWSER_RUNTIME_APP_KEY_NESSIE=${uoaBrowserRuntimeKey}`,
      '',
    ].join('\n'),
  )
  assertPrivateEnvFile(fixture)
})

test('deployment-side UOA billing validation requires usable independent credentials', () => {
  const validResult = runUoaBillingValidator(
    uoaBillingAppKey,
    uoaBillingActorKey,
  )
  assert.equal(validResult.status, 0, validResult.stderr)

  for (const browserKey of ['', 'invalid-browser-key', uoaBillingAppKey]) {
    const refused = runUoaBillingValidator(uoaBillingAppKey, uoaBillingActorKey, browserKey)
    assert.notEqual(refused.status, 0)
    assert.ok(!refused.stderr.includes(uoaBrowserRuntimeKey))
  }
  const malformedAppKey = 'invalid-uoa-app-key'
  const appKeyResult = runUoaBillingValidator(
    malformedAppKey,
    uoaBillingActorKey,
  )
  assert.notEqual(appKeyResult.status, 0)
  assert.doesNotMatch(appKeyResult.stderr, new RegExp(malformedAppKey, 'u'))

  const malformedActor = JSON.stringify({
    alg: 'RS256',
    d: 'not-private-key-material',
    e: 'AQAB',
    kid: 'invalid',
    kty: 'RSA',
    n: 'not-a-modulus',
    use: 'sig',
  })
  const actorResult = runUoaBillingValidator(
    uoaBillingAppKey,
    malformedActor,
  )
  assert.notEqual(actorResult.status, 0)
  assert.doesNotMatch(actorResult.stderr, /not-private-key-material/u)
})

test('UOA billing installer rejects either malformed secret without printing it', () => {
  const malformedAppKey = makeInstallerFixture('', uoaBillingInstallerSource)
  const appKeyResult = runInstaller(
    malformedAppKey.installer,
    `invalid-uoa-key\n${uoaBillingActorKey}\n${uoaBrowserRuntimeKey}`,
  )
  assert.notEqual(appKeyResult.status, 0)
  assert.doesNotMatch(appKeyResult.stderr, /invalid-uoa-key/u)

  const malformedActor = makeInstallerFixture('', uoaBillingInstallerSource)
  const actorResult = runInstaller(
    malformedActor.installer,
    `${uoaBillingAppKey}\nprivate-actor-material\n${uoaBrowserRuntimeKey}`,
  )
  assert.notEqual(actorResult.status, 0)
  assert.doesNotMatch(actorResult.stderr, /private-actor-material/u)
})

test('deployment supplies the dedicated Nessie Ledger key over SSH stdin', () => {
  const workflow = readFileSync(workflowSource, 'utf8')
  assert.match(
    workflow,
    /LEDGER_PROXY_TOKEN: \$\{\{ secrets\.LEDGER_PROXY_TOKEN \}\}/u,
  )
  assert.match(
    workflow,
    /bash infrastructure\/compose\/set-ledger-app-key\.sh/u,
  )
  assert.doesNotMatch(
    workflow,
    /LEDGER_BILLING_READ_APP_KEY_NESSIE/u,
  )
  assert.match(
    workflow,
    /UOA_BILLING_APP_KEY_NESSIE: \$\{\{ secrets\.UOA_BILLING_APP_KEY_NESSIE \}\}/u,
  )
  assert.match(
    workflow,
    /UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: \$\{\{ secrets\.UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE \}\}/u,
  )
  const validationPosition = workflow.indexOf(
    'node infrastructure/compose/validate-uoa-billing-credentials.mjs',
  )
  const installationPosition = workflow.indexOf(
    'bash infrastructure/compose/set-uoa-billing-credentials.sh',
  )
  assert.ok(validationPosition >= 0)
  assert.ok(validationPosition < installationPosition)
  assert.match(
    workflow,
    /bash infrastructure\/compose\/set-uoa-billing-credentials\.sh/u,
  )
})
