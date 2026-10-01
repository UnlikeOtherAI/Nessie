// Each first-owner invariant consumes a separate published lexical fixture.
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { provisionFixture } from './provision-protected-test-fixture.mjs'
import { loadFixture, testEnvironment, validateDistinctFixtures, validateLiveFixture,
  withoutFixtureEnvironment } from './protected-test-environment.mjs'
import { testProcess } from './ci-test-process.mjs'

export const PRISTINE_BOOTSTRAP_PROFILES = Object.freeze([
  ['bootstrap_owner', 'test:local-bootstrap-owner-isolation'],
  ['bootstrap_sequence', 'test:local-bootstrap-sequence-isolation'],
  ['bootstrap_origin', 'test:local-bootstrap-origin-isolation'],
  ['bootstrap_boot', 'test:local-bootstrap-boot-isolation'],
  ['bootstrap_mode', 'test:local-bootstrap-mode-isolation'],
].map(([group, task]) => Object.freeze({ group, task })))

const verifyInstalled = async (fixture) => {
  const { Client } = createRequire(resolve(import.meta.dirname, '../packages/db/package.json'))('pg')
  await validateLiveFixture(fixture, (url) => new Client({ connectionString: url }))
}
const runTask = (task, env) => testProcess(process.execPath, [
  resolve(import.meta.dirname, '../node_modules/turbo/bin/turbo'), 'run', task,
  '--filter=@nessie/api', '--concurrency=1',
], { env, label: `Pristine bootstrap ${task}` })

export async function runPristineBootstrapProfiles({
  ciService = false, env = process.env, provision = provisionFixture,
  load = loadFixture, verify = verifyInstalled, run = runTask,
} = {}) {
  const used = []
  for (const { group, task } of PRISTINE_BOOTSTRAP_PROFILES) {
    const file = await provision({
      arguments_: [`--group=${group}`, '--local-identity', ...(ciService ? ['--ci-service'] : [])],
      env: { ...env, GITHUB_ENV: undefined },
    })
    const fixture = await load(file)
    for (const earlier of used) validateDistinctFixtures(earlier, fixture)
    await verify(fixture)
    used.push(fixture)
    const child = testEnvironment(withoutFixtureEnvironment(env), fixture)
    delete child.GITHUB_ENV
    child.NESSIE_TEST_PRISTINE_DATABASE = 'true'
    await run(task, child)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2)
    if (args.length > 1 || args.some((value) => value !== '--ci-service')) {
      throw new Error('Pristine bootstrap profiles refused.')
    }
    await runPristineBootstrapProfiles({ ciService: args.includes('--ci-service') })
  } catch {
    console.error('A mandatory pristine bootstrap profile refused or failed.')
    process.exitCode = 1
  }
}
