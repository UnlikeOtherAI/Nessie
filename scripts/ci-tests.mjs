// Build the original Turbo test graph once, then overlap API and worker only
// when their databases are explicitly isolated. Ordinary pnpm test stays serial.
//
// CI splits the suites across runners instead (`CI_TEST_GROUP`, one leg of the
// Test matrix): the API suite, the worker's unit and database suites, the
// executor packages, and every other package. One runner held all of them and
// took 25-31 minutes, 18 of them the API suite and 21 the worker's. The
// executor packages were the last eight minutes of the "other" leg's fifteen
// (2026-10-06), so they have a runner of their own. A leg builds only its own closure,
// runs against its own database, and `CI_TEST_SHARD` (`i/n`) splits the API
// and worker database suites further with Node's --test-shard.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { delimiter, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function testPlan(graph) {
  const tasks = graph.tasks.filter((task) => task.command && task.command !== '<NONEXISTENT>')
  const packages = [...new Set(tasks.filter((task) => task.task === 'test').map((task) => task.package))]
  return {
    builds: [...new Set(tasks.filter((task) => task.task === 'build').map((task) => task.package))],
    groups: [
      { name: 'worker', packages: packages.filter((name) => name === '@nessie/worker'), concurrency: 1 },
      { name: 'api', packages: packages.filter((name) => name === '@nessie/api'), concurrency: 1 },
      { name: 'other', packages: packages.filter((name) => !['@nessie/api', '@nessie/worker'].includes(name)), concurrency: 2 },
    ].filter((group) => group.packages.length),
  }
}

export function validateDatabases(env) {
  const identity = (value) => {
    if (!value) throw new Error('DATABASE_URL and WORKER_TEST_DATABASE_URL are required')
    let url
    try { url = new URL(value) } catch { throw new Error('Invalid test database URL') }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2) {
      throw new Error('Test databases must be named PostgreSQL databases')
    }
    // Require distinct database names even across host aliases/proxies.
    return decodeURIComponent(url.pathname)
  }
  if (identity(env.DATABASE_URL) === identity(env.WORKER_TEST_DATABASE_URL)) {
    throw new Error('Worker and API tests require different database names')
  }
}

function buildConcurrency(env) {
  const concurrency = Number(env.TURBO_CONCURRENCY ?? 2)
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 2) {
    throw new Error('TURBO_CONCURRENCY must be an integer from 1 to 2 for test prerequisite builds')
  }
  return concurrency
}

export async function runTests({ graph, env, run }) {
  validateDatabases(env)
  const plan = testPlan(graph)
  const filters = (packages) => packages.map((name) => `--filter=${name}`)
  if (plan.builds.length) {
    await run(['build', `--concurrency=${buildConcurrency(env)}`, ...filters(plan.builds)], env)
  }
  // --only is safe only here: the complete original graph's builds finished,
  // and the worker gets an exclusive database. Never compile during tests.
  const results = await Promise.allSettled(plan.groups.map((group) => run([
    'test', '--only', '--continue', `--concurrency=${group.concurrency}`, ...filters(group.packages),
  ], { ...env, DATABASE_URL: group.name === 'worker' ? env.WORKER_TEST_DATABASE_URL : env.DATABASE_URL })))
  if (results.some((result) => result.status === 'rejected')) throw new Error('One or more test groups failed')
}

/**
 * The CI test legs: which planned group each draws its packages from, and —
 * for a leg that runs one package's script directly rather than through Turbo
 * — which script, and whether it may be sharded.
 */
export const EXECUTOR_PACKAGES = ['@nessie/executor', '@nessie/executor-manage', '@nessie/mcp-manage']

export const TEST_LEGS = {
  api: { group: 'api', script: 'test', shardable: true },
  'worker-unit': { group: 'worker', script: 'test:unit', shardable: false },
  'worker-db': { group: 'worker', script: 'test:db', shardable: true },
  // Two legs share the planned "other" group, so the local run's grouping and
  // its shared-database ordering stay as they were. The executor packages run
  // one at a time: their suites start real processes (coding-session hosts,
  // agents, PTYs) and wait on them in wall-clock windows, and on a two-vCPU
  // runner another package's database suites beside them starved a session
  // host for half a minute. The leg still ends well inside the longest ones.
  executors: { group: 'other', only: EXECUTOR_PACKAGES, shardable: false, concurrency: 1 },
  other: { group: 'other', except: EXECUTOR_PACKAGES, shardable: false },
}

/** The packages one leg runs, from the full scoped plan; empty when the scope left it nothing. */
export function legPackages(plan, leg) {
  const definition = TEST_LEGS[leg]
  if (!definition) throw new Error(`Unknown CI test leg "${leg}"`)
  const packages = plan.groups.find((group) => group.name === definition.group)?.packages ?? []
  return packages.filter((name) => (
    (!definition.only || definition.only.includes(name)) && !definition.except?.includes(name)
  ))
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
export async function runLeg({ leg, shard, packages, graph, scripts, env, run, runScript }) {
  const definition = TEST_LEGS[leg]
  if (!definition) throw new Error(`Unknown CI test leg "${leg}"`)
  if (shard && !definition.shardable) throw new Error(`The ${leg} leg cannot be sharded`)
  if (!packages.length) return false
  const filters = (names) => names.map((name) => `--filter=${name}`)
  const builds = testPlan(graph).builds
  if (builds.length) await run(['build', `--concurrency=${buildConcurrency(env)}`, ...filters(builds)], env)
  if (!definition.script) {
    await run(['test', '--only', '--continue', `--concurrency=${definition.concurrency ?? 2}`, ...filters(packages)], env)
    return true
  }
  const [name] = packages
  const directory = graph.tasks.find((task) => task.package === name && task.task === 'test')?.directory
  if (!directory) throw new Error(`No test task for ${name} in the leg's graph`)
  await runScript(directory, shardedScript(scripts(name, directory)[definition.script], shard), env)
  return true
}

function turbo(args, env, capture = false) {
  return new Promise((resolve, reject) => {
    // A test pass is replayed only in CI, where the database is new every run.
    const forced = args[0] === 'test' && !env.CI ? { ...env, TURBO_FORCE: 'true' } : env
    // Calling the JS entry avoids shell quoting and Windows .cmd spawning.
    const child = spawn(process.execPath, ['node_modules/turbo/bin/turbo', 'run', ...args], {
      env: forced, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', windowsHide: true,
    })
    let output = ''
    if (capture) child.stdout.on('data', (chunk) => { output += chunk })
    child.on('error', reject)
    child.on('close', (code) => code === 0 ? resolve(output) : reject(new Error(`Turbo ${args[0]} failed (${code})`)))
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
  return new Promise((resolve, reject) => {
    const child = spawn(script, {
      cwd: directory, env: scriptEnv, shell: true, stdio: 'inherit', windowsHide: true,
    })
    child.on('error', reject)
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`"${script}" failed (${code})`)))
  })
}

/**
 * What a leg that runs a package script would test, as one key: Turbo's hash
 * of the package's test task — its files, the packages it depends on, the
 * declared environment and the migrations — with the script and the shard.
 * Turbo replays an unchanged task by itself; a script it does not run needs
 * this to be skipped the same way. Empty for a leg Turbo runs, or with
 * nothing in scope.
 */
export function legPassKey({ leg, shard, packages, graph, scripts }) {
  const definition = TEST_LEGS[leg]
  if (!definition) throw new Error(`Unknown CI test leg "${leg}"`)
  if (!definition.script || !packages.length) return ''
  const [name] = packages
  const task = graph.tasks.find((entry) => entry.package === name && entry.task === 'test')
  if (!task?.hash) return ''
  const script = shardedScript(scripts(name, task.directory)[definition.script], shard)
  return createHash('sha256').update(JSON.stringify([leg, task.hash, script])).digest('hex')
}

async function mainLeg(leg, env, keyOnly = false) {
  const shard = env.CI_TEST_SHARD?.trim() || undefined
  const scope = (env.TURBO_SCOPE ?? '').split(/\s+/).filter(Boolean)
  const plan = testPlan(JSON.parse(await turbo(['test', ...scope, '--dry-run=json'], env, true)))
  const packages = legPackages(plan, leg)
  if (!packages.length) {
    if (keyOnly) return
    console.log(`No ${leg} tests are in this change's scope; nothing to run.`)
    return
  }
  const graph = JSON.parse(await turbo(['test', ...packages.map((name) => `--filter=${name}`), '--dry-run=json'], env, true))
  const manifests = new Map()
  for (const task of graph.tasks.filter((entry) => entry.task === 'test' && packages.includes(entry.package))) {
    manifests.set(task.package, JSON.parse(await readFile(join(task.directory, 'package.json'), 'utf8')).scripts ?? {})
  }
  if (keyOnly) {
    const key = legPassKey({ graph, leg, packages, scripts: (name) => manifests.get(name) ?? {}, shard })
    if (leg === 'api' && !key) throw new Error('Selected API suite has no test input hash')
    console.log(`key=${key}`)
    return
  }
  await runLeg({
    env,
    graph,
    leg,
    packages,
    run: turbo,
    runScript: packageScript,
    scripts: (name) => manifests.get(name) ?? {},
    shard,
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const leg = process.env.CI_TEST_GROUP?.trim()
    if (process.argv.includes('--prepared-api-shard')) {
      if (!process.env.CI_TEST_SHARD) throw new Error('CI_TEST_SHARD is required')
      if (!process.env.DATABASE_URL?.trim()) throw new Error('DATABASE_URL is required for an API test shard')
      const { scripts } = JSON.parse(await readFile('api/package.json', 'utf8'))
      await packageScript('api', shardedScript(scripts.test, process.env.CI_TEST_SHARD), process.env)
    } else if (leg) {
      await mainLeg(leg, process.env, process.argv.includes('--pass-key'))
    } else {
      validateDatabases(process.env)
      const scope = (process.env.TURBO_SCOPE ?? '').split(/\s+/).filter(Boolean)
      const graph = JSON.parse(await turbo(['test', ...scope, ...process.argv.slice(2), '--dry-run=json'], process.env, true))
      await runTests({ graph, env: process.env, run: turbo })
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
