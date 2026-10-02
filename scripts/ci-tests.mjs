// Build the original Turbo test graph once, then overlap API and worker only
// when their databases are explicitly isolated. Ordinary pnpm test stays serial.
//
// CI splits the suites across runners instead (`CI_TEST_GROUP`, one leg of the
// Test matrix): the API suite, the worker's unit and database suites, and every
// other package. One runner held all of them and took 25-31 minutes, 18 of
// them the API suite and 21 the worker's. A leg builds only its own closure,
// runs against its own database, and `CI_TEST_SHARD` (`i/n`) splits the API
// and worker database suites further with Node's --test-shard.
import { readFile } from 'node:fs/promises'
import { delimiter, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { loadFixture, servingEnvironment, validateDistinctFixtures,
  validateFixtureEnvironment, validateLiveFixture, withoutFixtureEnvironment } from './protected-test-environment.mjs'
import { testProcess } from './ci-test-process.mjs'
import { profiledTestEnvironment } from './test-fixture-profile.mjs'

export function testPlan(graph) {
  const tasks = graph.tasks.filter((task) => task.command && task.command !== '<NONEXISTENT>')
  const packages = [...new Set(tasks.filter((task) => task.task === 'test').map((task) => task.package))]
  return {
    builds: [...new Set(tasks.filter((task) => task.task === 'build').map((task) => task.package))],
    groups: [
      { name: 'worker', packages: packages.filter((name) => name === '@nessie/worker'), concurrency: 1 },
      { name: 'api', packages: packages.filter((name) => name === '@nessie/api'), concurrency: 1 },
      { name: 'other', packages: packages.filter((name) => !['@nessie/api', '@nessie/worker'].includes(name)), concurrency: 1 },
    ].filter((group) => group.packages.length),
  }
}

export function validateDatabases(fixtures) {
  const all = [fixtures?.api, fixtures?.worker, fixtures?.apiUoa, fixtures?.workerUoa]
  for (let index = 0; index < all.length; index += 1) {
    for (const earlier of all.slice(0, index)) validateDistinctFixtures(earlier, all[index])
  }
}

export async function runTests({ graph, env, fixtures, run, report = console.log }) {
  validateDatabases(fixtures)
  const plan = testPlan(graph)
  const childEnvironment = (name) => name === 'worker'
    ? profiledTestEnvironment(env, fixtures.worker, env.NESSIE_WORKER_TEST_UOA_FIXTURE_FILE,
      env.NESSIE_WORKER_TEST_FIXTURE_FILE)
    : profiledTestEnvironment(env, fixtures.api, env.NESSIE_TEST_UOA_FIXTURE_FILE)
  const filters = (packages) => packages.map((name) => `--filter=${name}`)
  if (plan.builds.length) {
    await run(['build', '--concurrency=4', ...filters(plan.builds)], servingEnvironment(env, fixtures.api))
  }
  // This original sweep claims real queue work. Finish it before any ordinary
  // API/other-package writer starts against their shared protected fixture.
  if (plan.groups.some((group) => group.name === 'api')) await run([
    'test:browser-teardown-provider-isolation', '--concurrency=1', '--filter=@nessie/api', '--only',
  ], childEnvironment('api'))
  // The transaction-boundary proofs are required with the worker database leg.
  // The complete graph's build closure has finished above; --only keeps its
  // private migrator in the test parent rather than a dependency build.
  if (plan.groups.some((group) => group.name === 'worker')) await run([
    'test:run-transactions-native', '--concurrency=1', '--filter=@nessie/worker', '--only',
  ], childEnvironment('worker'))
  // The complete provider cohort owns real queue work too. Finish its fixed
  // independent processes before ordinary worker writers or overlapping groups.
  if (plan.groups.some((group) => group.name === 'worker')) await run([
    'test:deepcrm-isolation', '--concurrency=1', '--filter=@nessie/worker', '--only',
  ], childEnvironment('worker'))
  // --only is safe only here: the complete original graph's builds finished,
  // and the worker gets an exclusive database. Never compile during tests.
  // API and other packages share a fixture pair, so their files must not
  // change its installation profile concurrently. The worker pair is exclusive.
  let contentTail = Promise.resolve()
  const results = await Promise.allSettled(plan.groups.map((group) => {
    const runGroup = () => run([
      'test', '--only', '--continue', `--concurrency=${group.concurrency}`, ...filters(group.packages),
    ], childEnvironment(group.name))
    if (group.name === 'worker') return runGroup()
    const result = contentTail.then(runGroup)
    contentTail = result.catch(() => undefined)
    return result
  }))
  const failed = []
  for (let index = 0; index < results.length; index += 1) {
    const status = results[index].status === 'fulfilled' ? 'passed' : 'failed'
    report(`Test group ${plan.groups[index].name}: ${status}`)
    if (status === 'failed') failed.push(plan.groups[index].name)
  }
  if (failed.length) throw new Error(`Test groups failed: ${failed.join(', ')}`)
}

/**
 * The CI test legs: which planned group each draws its packages from, and —
 * for a leg that runs one package's script directly rather than through Turbo
 * — which script, and whether it may be sharded.
 */
export const TEST_LEGS = {
  api: { group: 'api', script: 'test', shardable: true },
  'worker-unit': { group: 'worker', script: 'test:unit', shardable: false },
  'worker-db': { group: 'worker', script: 'test:db', shardable: true },
  other: { group: 'other', shardable: false },
}

/** The packages one leg runs, from the full scoped plan; empty when the scope left it nothing. */
export function legPackages(plan, leg) {
  const definition = TEST_LEGS[leg]
  if (!definition) throw new Error(`Unknown CI test leg "${leg}"`)
  return plan.groups.find((group) => group.name === definition.group)?.packages ?? []
}

/**
 * A package script with Node's test shard inserted. Only a script that is a
 * plain `node --test` invocation can be split, so a script that grows another
 * shape fails the leg loudly instead of silently running everything n times.
 */
export function shardedScript(script, shard) {
  if (!shard) return script
  if (!/^[1-9]\d*\/[1-9]\d*$/.test(shard)) throw new Error(`Invalid test shard "${shard}"`)
  const [index, total] = shard.split('/').map(Number)
  if (index > total) throw new Error(`Invalid test shard "${shard}"`)
  if (!script?.startsWith('node --test ')) {
    throw new Error(`Cannot shard "${script}": the script must be a plain "node --test" invocation`)
  }
  return script.replace(/^node --test /, `node --test --test-shard=${shard} `)
}

/**
 * Run one leg: build what its tests need, then test. `graph` is the dry run
 * narrowed to the leg's packages, so the builds are exactly its closure.
 * Returns false when the scope left the leg nothing to run.
 */
export async function runLeg({ leg, shard, packages, graph, scripts, env, fixture, uoaFixture, run, runScript }) {
  const definition = TEST_LEGS[leg]
  if (!definition) throw new Error(`Unknown CI test leg "${leg}"`)
  if (shard && !definition.shardable) throw new Error(`The ${leg} leg cannot be sharded`)
  if (!packages.length) return false
  validateFixtureEnvironment(fixture)
  validateDistinctFixtures(fixture, uoaFixture)
  const testEnv = profiledTestEnvironment(env, fixture, env.NESSIE_TEST_UOA_FIXTURE_FILE)
  const filters = (names) => names.map((name) => `--filter=${name}`)
  const builds = testPlan(graph).builds
  if (builds.length) await run(['build', '--concurrency=4', ...filters(builds)], servingEnvironment(env, fixture))
  if (leg === 'api' && (!shard || shard === '1/3')) await run([
    'test:browser-teardown-provider-isolation', '--concurrency=1', '--filter=@nessie/api', '--only',
  ], testEnv)
  if (leg === 'worker-db' && (!shard || shard === '1/2')) {
    // The build graph above ran with serving-only variables. This test parent
    // receives the private migrator for its owned native transaction fixture.
    await run([
      'test:run-transactions-native', '--concurrency=1', '--filter=@nessie/worker', '--only',
    ], testEnv)
    await run(['test:deepcrm-isolation', '--concurrency=1', '--filter=@nessie/worker', '--only'], testEnv)
  }
  if (!definition.script) {
    await run(['test', '--only', '--continue', '--concurrency=1', ...filters(packages)], testEnv)
    return true
  }
  const [name] = packages
  const directory = graph.tasks.find((task) => task.package === name && task.task === 'test')?.directory
  if (!directory) throw new Error(`No test task for ${name} in the leg's graph`)
  const script = shardedScript(scripts(name, directory)[definition.script], shard)
  // TAP prints the original assertion/source diagnostics before a leaking
  // legacy fixture can prevent the file's final summary from arriving.
  const diagnostic = script.startsWith('node --test ') && !script.includes('--test-reporter=')
    ? script.replace(/^node --test /, 'node --test --test-reporter=tap ') : script
  await runScript(directory, diagnostic, testEnv)
  return true
}

function turbo(args, env, capture = false) {
  // Calling the JS entry avoids shell quoting and Windows .cmd spawning.
  return testProcess(process.execPath, ['node_modules/turbo/bin/turbo', 'run', ...args], {
    env, capture, label: `Turbo ${args[0]}`,
  })
}

// These are trusted package.json scripts. Use the host shell, like pnpm run,
// without spawning a Windows .cmd shim as an executable or requiring POSIX sh.
export function packageScript(directory, script, env) {
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
  const scriptEnv = {
    ...env,
    [pathKey]: [resolve(directory, 'node_modules/.bin'), resolve('node_modules/.bin'),
      dirname(process.execPath), env[pathKey] ?? ''].join(delimiter),
  }
  return testProcess(script, [], { cwd: directory, env: scriptEnv, shell: true, label: 'Package test script' })
}

async function mainLeg(leg, env) {
  const shard = env.CI_TEST_SHARD?.trim() || undefined
  const scope = (env.TURBO_SCOPE ?? '').split(/\s+/).filter(Boolean)
  const plan = testPlan(JSON.parse(await turbo(['test', ...scope, '--dry-run=json'], withoutFixtureEnvironment(env), true)))
  const packages = legPackages(plan, leg)
  if (!packages.length) {
    console.log(`No ${leg} tests are in this change's scope; nothing to run.`)
    return
  }
  const fixture = await loadFixture(env.NESSIE_TEST_FIXTURE_FILE)
  const uoaFixture = await loadFixture(env.NESSIE_TEST_UOA_FIXTURE_FILE)
  validateDistinctFixtures(fixture, uoaFixture)
  await validateInstalled(fixture)
  await validateInstalled(uoaFixture)
  const graph = JSON.parse(await turbo(['test', ...packages.map((name) => `--filter=${name}`), '--dry-run=json'],
    servingEnvironment(env, fixture), true))
  const manifests = new Map()
  for (const task of graph.tasks.filter((entry) => entry.task === 'test' && packages.includes(entry.package))) {
    manifests.set(task.package, JSON.parse(await readFile(join(task.directory, 'package.json'), 'utf8')).scripts ?? {})
  }
  await runLeg({
    env,
    fixture,
    uoaFixture,
    graph,
    leg,
    packages,
    run: turbo,
    runScript: packageScript,
    scripts: (name) => manifests.get(name) ?? {},
    shard,
  })
}

async function validateInstalled(fixture) {
  const { Client } = createRequire(resolve(import.meta.dirname, '../packages/db/package.json'))('pg')
  await validateLiveFixture(fixture, (url) => new Client({ connectionString: url }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const leg = process.env.CI_TEST_GROUP?.trim()
    if (leg) {
      await mainLeg(leg, process.env)
    } else {
      const fixtures = {
        api: await loadFixture(process.env.NESSIE_TEST_FIXTURE_FILE),
        worker: await loadFixture(process.env.NESSIE_WORKER_TEST_FIXTURE_FILE),
        apiUoa: await loadFixture(process.env.NESSIE_TEST_UOA_FIXTURE_FILE),
        workerUoa: await loadFixture(process.env.NESSIE_WORKER_TEST_UOA_FIXTURE_FILE),
      }
      validateDatabases(fixtures)
      for (const fixture of Object.values(fixtures)) await validateInstalled(fixture)
      const scope = (process.env.TURBO_SCOPE ?? '').split(/\s+/).filter(Boolean)
      const graph = JSON.parse(await turbo(['test', ...scope, ...process.argv.slice(2), '--dry-run=json'],
        servingEnvironment(process.env, fixtures.api), true))
      await runTests({ graph, env: process.env, fixtures, run: turbo })
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
