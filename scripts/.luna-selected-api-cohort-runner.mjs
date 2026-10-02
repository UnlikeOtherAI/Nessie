import { execFileSync, spawn } from 'node:child_process'
import { open, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writePrivateFixtureFile } from './private-test-fixture-files.mjs'

const repository = resolve(import.meta.dirname, '..')
const files = [
  'test/agent-ownership.test.ts',
  'test/agent-edit-authority.test.ts',
  'test/agent-edit-authority-cloning.test.ts',
  'test/agent-todos-db.test.ts',
  'test/agent-todos-constraints.test.ts',
]

function requiredEnvironment(name) {
  const value = process.env[name]
  if (!value || !/^[A-Za-z]:\\/.test(value)) throw new Error(`Missing private runner setting: ${name}`)
  return value
}

function testEncryptionEnvironment(yaml) {
  const ring = yaml.match(/^\s+NESSIE_ENCRYPTION_KEY_RING:\s*'(?<value>.*)'\s*$/m)?.groups?.value
  const version = yaml.match(/^\s+NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION:\s*(?<value>[^\r\n]+)\s*$/m)
    ?.groups?.value?.trim()
  if (!ring || !version) throw new Error('CI test encryption environment unavailable')
  return { NESSIE_ENCRYPTION_KEY_RING: ring, NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: version }
}

function summaryTotals(output) {
  const values = new Map()
  for (const match of output.matchAll(/^\s*(?:ℹ\s+|#\s*)?(tests|pass|fail|skipped)\s+(\d+)\s*$/gm)) {
    values.set(match[1], Number(match[2]))
  }
  if (!['tests', 'pass', 'fail', 'skipped'].every((key) => values.has(key))) return null
  return Object.fromEntries(['tests', 'pass', 'fail', 'skipped'].map((key) => [key, values.get(key)]))
}

async function main() {
  const fixtureFile = requiredEnvironment('NESSIE_SELECTED_FIXTURE_FILE')
  const proofDirectory = requiredEnvironment('NESSIE_SELECTED_PROOF_DIRECTORY')
  const yaml = await readFile(join(repository, '.github/workflows/ci.yml'), 'utf8')
  const logPath = join(proofDirectory, 'selected49-rerun.log')
  const resultPath = join(proofDirectory, 'selected49-rerun-result.json')
  await writePrivateFixtureFile(logPath, `source=${execFileSync('git',
    ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).trim()}\n`)
  const log = await open(logPath, 'a')
  const env = {
    ...process.env,
    NESSIE_TEST_FIXTURE_FILE: fixtureFile,
    ...testEncryptionEnvironment(yaml),
  }
  delete env.NESSIE_SELECTED_FIXTURE_FILE
  delete env.NESSIE_SELECTED_PROOF_DIRECTORY

  const arguments_ = [
    resolve(repository, 'scripts/with-protected-test-fixture.mjs'), '--',
    process.execPath, resolve(repository, 'node_modules/turbo/bin/turbo'),
    'run', 'test:app-surface-unit', '--filter=@nessie/api', '--concurrency=1', '--env-mode=loose',
    '--', ...files,
  ]
  let childError
  const child = spawn(process.execPath, arguments_, {
    cwd: repository,
    env,
    stdio: ['ignore', log.fd, log.fd],
    windowsHide: true,
    shell: false,
  })
  child.once('error', (error) => { childError = error })
  const exit = await new Promise((done) => child.once('close', (code, signal) => done({ code, signal })))
  await log.close()

  const output = await readFile(logPath, 'utf8')
  const totals = summaryTotals(output)
  const status = childError ? 'spawn_failed'
    : totals === null ? 'inconclusive'
      : exit.code === 0 && totals.fail === 0 ? 'passed' : 'test_failed'
  const result = {
    status,
    exitCode: exit.code,
    signal: exit.signal,
    totals,
    logFile: logPath,
    ...(childError ? { spawnErrorCode: childError.code ?? null } : {}),
  }
  await writePrivateFixtureFile(resultPath, `${JSON.stringify(result)}\n`)
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (status !== 'passed') process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main()
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ status: 'runner_failed', message: error.message })}\n`)
    process.exitCode = 1
  }
}
