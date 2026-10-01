// A process-composition boundary: tool/service children receive no offline DDL credentials.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadFixture, servingEnvironment, validateLiveFixture } from './protected-test-environment.mjs'
import { testProcess } from './ci-test-process.mjs'

export async function runServingCommand({ command, arguments_, env = process.env, spawnChild = spawn }) {
  if (!command || !Array.isArray(arguments_)) throw new Error('Protected serving command refused.')
  const fixture = await loadFixture(env.NESSIE_TEST_FIXTURE_FILE)
  const { Client } = createRequire(resolve(import.meta.dirname, '../packages/db/package.json'))('pg')
  await validateLiveFixture(fixture, (url) => new Client({ connectionString: url }))
  const childEnv = servingEnvironment(env, fixture)
  await testProcess(command, arguments_, { env: childEnv, label: 'Protected serving command', spawnChild })
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [separator, command, ...arguments_] = process.argv.slice(2)
    if (separator !== '--') throw new Error('Protected serving command refused.')
    process.exitCode = await runServingCommand({ command, arguments_ })
  } catch {
    console.error('Protected serving command refused or failed.')
    process.exitCode = 1
  }
}
