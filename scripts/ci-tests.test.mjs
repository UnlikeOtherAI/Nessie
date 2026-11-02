import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { EXECUTOR_PACKAGES, TEST_LEGS, legPackages, legPassKey, packageScript, runLeg, runTests, shardedScript, testPlan, validateDatabases } from './ci-tests.mjs'

const env = {
  DATABASE_URL: 'postgresql://user:password@localhost:5432/api_tests',
  WORKER_TEST_DATABASE_URL: 'postgresql://user:password@localhost:5432/worker_tests',
}
const graph = { tasks: [
  { package: '@nessie/api', task: 'test', command: 'node --test' },
  { package: '@nessie/worker', task: 'test', command: 'node --test' },
  { package: '@nessie/runtime', task: 'test', command: 'node --test' },
  { package: '@nessie/empty', task: 'test', command: '<NONEXISTENT>' },
  { package: '@nessie/runtime', task: 'build', command: 'tsc' },
] }

test('a real package script preserves its directory, quoted arguments and exit status on the host', async (t) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'nessie test runner ')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'verify runner.mjs'), `
    import assert from 'node:assert/strict'
    import { delimiter, resolve } from 'node:path'
    import { writeFile } from 'node:fs/promises'
    assert.equal(process.argv[2], 'quoted value')
    assert.equal(process.cwd(), process.env.EXPECTED_DIRECTORY)
    assert.equal(process.env.PATH.split(delimiter)[0], resolve('node_modules/.bin'))
    await writeFile('completed', 'yes')
    process.exitCode = Number(process.env.FIXTURE_EXIT_CODE)
  `)
  const childEnv = { ...process.env, EXPECTED_DIRECTORY: directory, FIXTURE_EXIT_CODE: '0' }
  await packageScript(directory, 'node "verify runner.mjs" "quoted value"', childEnv)
  assert.equal(await readFile(join(directory, 'completed'), 'utf8'), 'yes')
  await assert.rejects(packageScript(directory, 'node "verify runner.mjs" "quoted value"', {
    ...childEnv, FIXTURE_EXIT_CODE: '7',
  }), /failed \(7\)/)
})

test('preserves dependency-added tests and builds from the original Turbo graph', () => {
  const plan = testPlan(graph)
  assert.deepEqual(plan.builds, ['@nessie/runtime'])
  assert.deepEqual(plan.groups.flatMap((group) => group.packages).sort(),
    ['@nessie/api', '@nessie/runtime', '@nessie/worker'])
  assert.equal(plan.groups.reduce((sum, group) => sum + group.concurrency, 0), 4)
})

test('never runs overlapping suites on the same database, including host aliases', () => {
  for (const value of [undefined, env.DATABASE_URL, 'postgres://other@127.0.0.1/api_tests?schema=other']) {
    assert.throws(() => validateDatabases({ ...env, WORKER_TEST_DATABASE_URL: value }))
  }
  assert.doesNotThrow(() => validateDatabases(env))
})

test('finishes all builds before overlapping test groups and isolates worker', async () => {
  let built = false
  let release
  const barrier = new Promise((resolve) => { release = resolve })
  const started = []
  await runTests({ graph, env, run: async (args, childEnv) => {
    if (args[0] === 'build') { built = true; return }
    assert.equal(built, true)
    assert.ok(args.includes('--only'))
    const worker = args.includes('--filter=@nessie/worker')
    assert.equal(childEnv.DATABASE_URL, worker ? env.WORKER_TEST_DATABASE_URL : env.DATABASE_URL)
    started.push(args)
    if (started.length === 3) release()
    await barrier
  } })
  assert.equal(started.length, 3)
})

test('build failure starts no tests; group failure still waits for the other suites', async () => {
  const calls = []
  await assert.rejects(runTests({ graph, env, run: async (args) => {
    calls.push(args[0]); throw new Error('compile error')
  } }))
  assert.deepEqual(calls, ['build'])
  let completed = 0
  await assert.rejects(runTests({ graph, env, run: async (args) => {
    if (args[0] === 'build') return
    if (args.includes('--filter=@nessie/api')) throw new Error('assertion failed')
    await new Promise((resolve) => setImmediate(resolve))
    completed++
  } }))
  assert.equal(completed, 2)
})

test('the isolated runner honors a smaller host build limit and refuses unsafe limits before spawning', async () => {
  const calls = []
  await runTests({ graph, env: { ...env, TURBO_CONCURRENCY: '2' }, run: async (args) => { calls.push(args) } })
  assert.ok(calls[0].includes('--concurrency=2'))
  assert.equal(calls.filter((args) => args[0] === 'test').length, 3)
  for (const value of ['0', '3', '8', '1.5', 'Infinity', 'invalid']) {
    let spawned = false
    await assert.rejects(runTests({ graph, env: { ...env, TURBO_CONCURRENCY: value }, run: async () => {
      spawned = true
    } }), /integer from 1 to 2/)
    assert.equal(spawned, false)
  }
})

test('each leg draws its packages from its planned group; an out-of-scope leg has none', () => {
  const plan = testPlan(graph)
  assert.deepEqual(legPackages(plan, 'api'), ['@nessie/api'])
  assert.deepEqual(legPackages(plan, 'worker-unit'), ['@nessie/worker'])
  assert.deepEqual(legPackages(plan, 'worker-db'), ['@nessie/worker'])
  assert.deepEqual(legPackages(plan, 'other'), ['@nessie/runtime'])
  assert.deepEqual(legPackages(plan, 'executors'), [])
  assert.deepEqual(legPackages(testPlan({ tasks: [] }), 'api'), [])
  assert.throws(() => legPackages(plan, 'desktop'), /Unknown CI test leg/)
})

test('a shard goes only into a plain node --test script, and only a valid one', () => {
  assert.equal(
    shardedScript('node --test --import tsx "test/**/*.test.ts"', '2/3'),
    'node --test --test-shard=2/3 --import tsx "test/**/*.test.ts"',
  )
  assert.equal(shardedScript('node --test x', undefined), 'node --test x')
  assert.throws(() => shardedScript('pnpm run test:unit && pnpm run test:db', '1/2'), /plain "node --test"/)
  for (const shard of ['0/2', '3/2', '1', 'a/b']) {
    assert.throws(() => shardedScript('node --test x', shard), /Invalid test shard/)
  }
})

test('a script leg builds its closure, then runs its sharded script in the package', async () => {
  const legGraph = { tasks: [
    { package: '@nessie/api', task: 'test', command: 'node --test', directory: 'api' },
    { package: '@nessie/runtime', task: 'build', command: 'tsc' },
  ] }
  const calls = []
  const ran = await runLeg({
    env,
    graph: legGraph,
    leg: 'api',
    packages: ['@nessie/api'],
    run: async (args) => { calls.push(['turbo', ...args]) },
    runScript: async (directory, script) => { calls.push(['script', directory, script]) },
    scripts: () => ({ test: 'node --test --import tsx "test/**/*.test.ts"' }),
    shard: '1/3',
  })
  assert.equal(ran, true)
  assert.deepEqual(calls, [
    ['turbo', 'build', '--concurrency=2', '--filter=@nessie/runtime'],
    ['script', 'api', 'node --test --test-shard=1/3 --import tsx "test/**/*.test.ts"'],
  ])
})

test('a single CI leg also honors the host build limit', async () => {
  const calls = []
  await runLeg({
    env: { ...env, TURBO_CONCURRENCY: '1' }, graph, leg: 'other', packages: ['@nessie/runtime'],
    run: async (args) => { calls.push(args) },
  })
  assert.ok(calls[0].includes('--concurrency=1'))
  assert.ok(calls[1].includes('--concurrency=2'))
})

test('the other leg tests its packages through Turbo and cannot be sharded', async () => {
  const calls = []
  const unexpected = async () => { throw new Error('unexpected') }
  await runLeg({
    env, graph: { tasks: [] }, leg: 'other', packages: ['@nessie/runtime'],
    run: async (args) => { calls.push(args) }, runScript: unexpected, scripts: () => ({}),
  })
  assert.deepEqual(calls, [['test', '--only', '--continue', '--concurrency=2', '--filter=@nessie/runtime']])
  await assert.rejects(runLeg({
    env, graph: { tasks: [] }, leg: 'other', packages: ['@nessie/runtime'], shard: '1/2',
    run: async () => {}, runScript: unexpected, scripts: () => ({}),
  }), /cannot be sharded/)
})

test('a leg with nothing in scope builds and runs nothing', async () => {
  const unexpected = async () => { throw new Error('unexpected') }
  const ran = await runLeg({
    env, graph: { tasks: [] }, leg: 'worker-db', packages: [], shard: '1/2',
    run: unexpected, runScript: unexpected, scripts: () => ({}),
  })
  assert.equal(ran, false)
})

test('the executor leg tests its packages one at a time', async () => {
  const calls = []
  await runLeg({
    env, graph: { tasks: [] }, leg: 'executors', packages: EXECUTOR_PACKAGES,
    run: async (args) => { calls.push(args) },
  })
  assert.deepEqual(calls, [['test', '--only', '--continue', '--concurrency=1', ...EXECUTOR_PACKAGES.map((name) => `--filter=${name}`)]])
})

test('the executor packages run in their own leg and nowhere else', () => {
  const task = (name) => ({ command: 'node --test', package: name, task: 'test' })
  const plan = testPlan({ tasks: [...EXECUTOR_PACKAGES, '@nessie/runtime', '@nessie/api'].map(task) })
  assert.deepEqual(legPackages(plan, 'executors'), EXECUTOR_PACKAGES)
  assert.deepEqual(legPackages(plan, 'other'), ['@nessie/runtime'])
  assert.deepEqual(plan.groups.find((group) => group.name === 'other').packages, [...EXECUTOR_PACKAGES, '@nessie/runtime'])
})

test('a script leg is keyed by what its suite reads, its script and its shard; a Turbo leg has no key', () => {
  const keyed = (overrides = {}) => legPassKey({
    graph: { tasks: [{ package: '@nessie/api', task: 'test', directory: 'api', hash: 'aaaa' }] },
    leg: 'api',
    packages: ['@nessie/api'],
    scripts: () => ({ test: 'node --test test' }),
    shard: '1/3',
    ...overrides,
  })
  assert.match(keyed(), /^[0-9a-f]{64}$/)
  assert.equal(keyed(), keyed())
  assert.notEqual(keyed(), keyed({ shard: '2/3' }))
  assert.notEqual(keyed(), keyed({ scripts: () => ({ test: 'node --test test other' }) }))
  assert.notEqual(keyed(), keyed({ graph: { tasks: [{ package: '@nessie/api', task: 'test', directory: 'api', hash: 'bbbb' }] } }))
  const worker = { tasks: [{ package: '@nessie/worker', task: 'test', directory: 'worker', hash: 'cccc' }] }
  const scripts = () => ({ 'test:unit': 'node --test a', 'test:db': 'node --test a' })
  assert.notEqual(
    legPassKey({ graph: worker, leg: 'worker-unit', packages: ['@nessie/worker'], scripts }),
    legPassKey({ graph: worker, leg: 'worker-db', packages: ['@nessie/worker'], scripts }),
  )
  assert.equal(keyed({ packages: [] }), '')
  assert.equal(keyed({ graph: { tasks: [{ package: '@nessie/api', task: 'test', directory: 'api' }] } }), '')
  assert.equal(legPassKey({ graph: { tasks: [] }, leg: 'other', packages: ['@nessie/runtime'], scripts: () => ({}) }), '')
})

// A replayed pass is sound only where the database is new every run, and only
// while something still runs every suite for real.
test('test passes are replayed in CI alone, and the nightly run replays none', async () => {
  const ci = parse(await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'))
  assert.ok(ci.on.schedule?.[0]?.cron)
  assert.equal(ci.env.TURBO_FORCE, "${{ github.event_name == 'schedule' }}")
  const steps = ci.jobs['test-legs'].steps
  const lookup = steps.find((step) => step.id === 'passed')
  assert.equal(lookup.with['lookup-only'], true)
  assert.match(lookup.if, /github\.event_name != 'schedule'/)
  assert.equal(lookup.with.key, steps.find((step) => String(step.uses).startsWith('actions/cache/save@')).with.key)
  for (const name of ['Generate Prisma client', 'Apply database migrations', 'Run this leg']) {
    assert.match(steps.find((step) => step.name === name).if, /steps\.passed\.outputs\.cache-hit != 'true'/, name)
  }
  for (const job of Object.values(ci.jobs)) {
    for (const step of job.steps ?? []) {
      assert.notEqual(step.with?.path, '.turbo/cache', 'no job saves its own archive of the Turbo cache')
      if (String(step.uses).includes('caching-for-turbo')) assert.match(step.uses, /@[0-9a-f]{40}$/, 'pinned to a commit')
    }
  }
  const turboJson = await readFile(new URL('../turbo.json', import.meta.url), 'utf8')
  // Inspect this task alone; adding another focused suite cannot alter its cache policy.
  const testTask = turboJson.match(/^    "test": \{[\s\S]*?^    \}/m)?.[0]
  assert.ok(testTask, 'the ordinary test task is configured')
  assert.doesNotMatch(testTask, /"cache": false/)
  assert.match(testTask, /"\$TURBO_ROOT\$\/api\/prisma\/\*\*"/)
  for (const file of ['turbo-scoped.mjs', 'ci-tests.mjs']) {
    assert.match(await readFile(new URL(file, import.meta.url), 'utf8'), /!(process\.)?env\.CI \? \{ \.\.\.(process\.)?env, TURBO_FORCE: 'true' \}/, file)
  }
})

// The matrix in ci.yml and TEST_LEGS must agree: every leg known, every
// sharded suite covered by each of its shards exactly once, and the required
// `Test` check standing for all of them — including a cancelled or failed leg.
test('the workflow runs every leg once, every shard once, behind the Test check', async () => {
  const ci = parse(await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'))
  const byGroup = new Map()
  for (const entry of ci.jobs['test-legs'].strategy.matrix.include) {
    assert.ok(TEST_LEGS[entry.group], `unknown test leg ${entry.group}`)
    byGroup.set(entry.group, [...(byGroup.get(entry.group) ?? []), entry.shard ?? ''])
  }
  assert.deepEqual([...byGroup.keys()].sort(), Object.keys(TEST_LEGS).sort())
  for (const [group, shards] of byGroup) {
    if (!TEST_LEGS[group].shardable || shards.every((shard) => shard === '')) {
      assert.deepEqual(shards, [''], `${group} runs once, unsharded`)
      continue
    }
    const total = Number(shards[0].split('/')[1])
    assert.deepEqual(shards.slice().sort(), Array.from({ length: total }, (_, i) => `${i + 1}/${total}`), `${group} shards`)
  }
  assert.equal(ci.jobs.test.name, 'Test')
  assert.equal(ci.jobs.test.needs, 'test-legs')
  assert.equal(ci.jobs.test.if, 'always()')
})
