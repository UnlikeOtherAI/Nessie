import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { installedWorkspace } from '../.github/actions/install-dependencies/workspace-cache.mjs'
import { ADMIN_COMPONENT_IDS } from './admin-components.mjs'
import { API_COMPONENT_IDS } from './api-components.mjs'
import { WORKER_COMPONENT_IDS, WORKER_DB_COMPONENT_IDS, WORKER_UNIT_COMPONENT_IDS, workerShardsForComponent } from './worker-components.mjs'
import {
  API_SHARDS_PER_COMPONENT,
  EXECUTOR_PACKAGES,
  SHARED_ADMIN_CI_HARNESS_INPUTS,
  SHARED_API_CI_HARNESS_INPUTS,
  SHARED_WORKER_CI_HARNESS_INPUTS,
  TEST_LEGS,
  adminComponentPassKey,
  affectedAdminComponentsForSingleFile,
  affectedWorkerComponentsForSingleFile,
  apiComponentPassKey,
  buildApiComponentCommand,
  buildApiShardMatrix,
  buildWorkerComponentCommand,
  buildWorkerShardMatrix,
  collectRepositoryFileHashes,
  componentOutputSlug,
  computeAdminComponentPassKeys,
  computeApiComponentPassKeys,
  computeComponentLegPassKey,
  computeWorkerComponentPassKeys,
  legPackages,
  legPassKey,
  packageScript,
  resolveSelectedAdminComponents,
  resolveSelectedWorkerComponents,
  resolveTurboEnv,
  runApiComponentShard,
  runWorkerComponentShard,
  runComponentLeg,
  runLeg,
  runTests,
  shardedScript,
  shouldBypassApiPassCache,
  testPlan,
  validateDatabases,
  verifyApiTestGate,
  workerComponentPassKey,
  writeApiShardReceipt,
  writeWorkerShardReceipt,
} from './ci-tests.mjs'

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
  assert.deepEqual(legPackages(plan, 'admin-unit'), [])
  assert.deepEqual(legPackages(plan, 'other'), ['@nessie/runtime'])
  assert.deepEqual(legPackages(plan, 'executors'), [])
  assert.deepEqual(legPackages(testPlan({ tasks: [] }), 'api'), [])
  assert.throws(() => legPackages(plan, 'desktop'), /Unknown CI test leg/)

  const withAdmin = testPlan({
    tasks: [...graph.tasks, { package: '@nessie/admin', task: 'test', command: 'node --test' }],
  })
  assert.deepEqual(legPackages(withAdmin, 'admin-unit'), ['@nessie/admin'])
  assert.deepEqual(legPackages(withAdmin, 'other'), ['@nessie/runtime'])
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
  const rawCi = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
  const ci = parse(rawCi)
  assert.ok(ci.on.schedule?.[0]?.cron)
  assert.ok(ci.on.workflow_dispatch?.inputs)
  assert.equal(
    ci.env.TURBO_FORCE,
    "${{ github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.force_full != false) }}",
  )
  assert.doesNotMatch(rawCi, /api-suite-v1-/)
  const steps = ci.jobs['test-legs'].steps
  const lookup = steps.find((step) => step.id === 'passed')
  assert.equal(lookup.with['lookup-only'], true)
  assert.match(lookup.if, /github\.event_name != 'schedule'/)
  assert.match(lookup.if, /workflow_dispatch/)
  assert.equal(lookup.with.key, steps.find((step) => String(step.uses).startsWith('actions/cache/save@')).with.key)
  for (const name of ['Generate Prisma client', 'Apply database migrations', 'Run this leg']) {
    assert.match(steps.find((step) => step.name === name).if, /steps\.passed\.outputs\.cache-hit != 'true'/, name)
  }
  for (const job of Object.values(ci.jobs)) {
    for (const step of job.steps ?? []) {
      assert.notEqual(step.with?.path, '.turbo/cache', 'no job saves its own archive of the Turbo cache')
      if (String(step.uses).includes('caching-for-turbo')) {
        assert.match(step.uses, /@[0-9a-f]{40}$/, 'pinned to a commit')
        assert.equal(step.with?.['server-port'], '0', 'concurrent jobs need independent cache listeners')
      }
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

// The matrix in ci.yml and TEST_LEGS/API_COMPONENT_IDS must agree: every leg known,
// dynamic API component shards keyed per-component, admin_e2e gated on request,
// and the required `Test` check verifying all of them fail-closed.
test('the workflow runs dynamic per-component API shards and test legs behind fail-closed Test check', async () => {
  const ci = parse(await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'))
  assert.ok(ci.jobs.scope)
  assert.equal(ci.jobs.scope.permissions, undefined)
  assert.ok(ci.jobs.scope.outputs.affected_api_components)
  assert.ok(ci.jobs.scope.outputs.affected_worker_components)
  assert.ok(ci.jobs.scope.outputs.affected_admin_components)
  assert.ok(ci.jobs.scope.outputs.test_worker_unit)
  assert.ok(ci.jobs.scope.outputs.test_worker_db)
  assert.ok(ci.jobs.scope.outputs.test_admin_unit)
  assert.ok(ci.jobs.scope.outputs.admin_e2e)

  const lintE2e = ci.jobs.lint.steps.find((step) => step.run?.includes('lint:e2e'))
  assert.equal(lintE2e.if, "steps.scope.outputs.admin_e2e == '1'")
  const typecheckE2e = ci.jobs.typecheck.steps.find((step) => step.run?.includes('typecheck:e2e'))
  assert.equal(typecheckE2e.if, "steps.scope.outputs.admin_e2e == '1'")

  const prep = ci.jobs['prepare-api-tests']
  assert.equal(prep.needs, 'scope')
  assert.ok(prep.services?.postgres, 'prepare-api-tests starts postgres to snapshot migrated schema')
  assert.equal(prep.steps.find((step) => step.uses?.includes('checkout')).with['persist-credentials'], false)
  assert.ok(prep.steps.some((step) => step.run?.includes('--api-pass-keys')))
  assert.ok(prep.steps.some((step) => step.run?.includes('--api-shard-matrix')))
  assert.ok(prep.steps.some((step) => step.run?.includes('--worker-pass-keys')))
  assert.ok(prep.steps.some((step) => step.run?.includes('--worker-shard-matrix')))
  assert.ok(prep.steps.some((step) => step.run?.includes('nessie-migrated-schema.sql')))

  for (const id of API_COMPONENT_IDS) {
    const slug = componentOutputSlug(id)
    const lookupStep = prep.steps.find((step) => step.id === `pass_${slug}`)
    assert.ok(lookupStep, `missing per-component cache lookup for ${id}`)
    assert.equal(lookupStep.uses, 'actions/cache/restore@v4')
    assert.equal(lookupStep.with['lookup-only'], true)
    assert.equal(lookupStep.with.path, `.turbo/api-pass/${id}`)
    assert.equal(lookupStep.with.key, `\${{ steps.keys.outputs.key_${slug} }}`)
    assert.match(lookupStep.if, /github\.event_name != 'schedule'/)
    assert.match(lookupStep.if, /bypass_cache != 'true'/)
  }

  for (const id of WORKER_COMPONENT_IDS) {
    const slug = componentOutputSlug(id)
    const lookupStep = prep.steps.find((step) => step.id === `pass_worker_${slug}`)
    assert.ok(lookupStep, `missing per-component worker cache lookup for ${id}`)
    assert.equal(lookupStep.uses, 'actions/cache/restore@v4')
    assert.equal(lookupStep.with['lookup-only'], true)
    assert.equal(lookupStep.with.path, `.turbo/worker-pass/${id}`)
    assert.equal(lookupStep.with.key, `\${{ steps.worker_keys.outputs.key_${slug} }}`)
    assert.match(lookupStep.if, /github\.event_name != 'schedule'/)
    assert.match(lookupStep.if, /bypass_cache != 'true'/)
  }

  const api = ci.jobs['api-shards']
  assert.equal(api.needs, 'prepare-api-tests')
  assert.equal(api.if, "needs.prepare-api-tests.outputs.has_shards == 'true'")
  assert.ok(api.steps.some((step) => step.run?.includes('--prepared-api-shard')))
  assert.ok(api.steps.some((step) => step.run?.includes('--write-shard-receipt')))
  assert.ok(api.steps.some((step) => step.run?.includes('nessie-migrated-schema.sql')))
  assert.ok(!api.steps.some((step) => step.uses?.includes('checkout') || step.name === 'Install dependencies'))
  assert.equal(api.steps.find((step) => step.uses?.includes('setup-node')).with['node-version'],
    '${{ needs.prepare-api-tests.outputs.node_version }}')

  const worker = ci.jobs['worker-shards']
  assert.ok(worker, 'worker-shards job exists')
  assert.equal(worker.needs, 'prepare-api-tests')
  assert.equal(worker.if, "needs.prepare-api-tests.outputs.has_worker_shards == 'true'")
  assert.ok(worker.steps.some((step) => step.run?.includes('--prepared-worker-shard')))
  assert.ok(worker.steps.some((step) => step.run?.includes('--write-worker-shard-receipt')))
  assert.ok(worker.steps.some((step) => step.run?.includes('nessie-migrated-schema.sql')))
  assert.ok(!worker.steps.some((step) => step.uses?.includes('checkout') || step.name === 'Install dependencies'))
  assert.equal(worker.steps.find((step) => step.uses?.includes('setup-node')).with['node-version'],
    '${{ needs.prepare-api-tests.outputs.node_version }}')

  const byGroup = new Map([
    ['api', ['1/2', '2/2']],
    ['worker-unit', ['1/2', '2/2']],
    ['worker-db', ['1/2', '2/2']],
  ])
  for (const entry of ci.jobs['test-legs'].strategy.matrix.include) {
    assert.ok(TEST_LEGS[entry.group], `unknown test leg ${entry.group}`)
    assert.notEqual(entry.group, 'worker-unit', 'worker-unit runs via prepared worker-shards')
    assert.notEqual(entry.group, 'worker-db', 'worker-db runs via prepared worker-shards')
    byGroup.set(entry.group, [...(byGroup.get(entry.group) ?? []), entry.shard ?? ''])
  }
  assert.deepEqual([...byGroup.keys()].sort(), Object.keys(TEST_LEGS).sort())
  for (const [group, shards] of byGroup) {
    if (!TEST_LEGS[group].shardable || shards.every((shard) => shard === '')) {
      assert.deepEqual(shards, [''], `${group} runs once, unsharded`)
      continue
    }
    const total = Number(shards[0].split('/')[1])
    assert.deepEqual(shards.slice().sort((a, b) => parseInt(a, 10) - parseInt(b, 10)), Array.from({ length: total }, (_, i) => `${i + 1}/${total}`), `${group} shards`)
  }
  const adminUiStep = ci.jobs['test-legs'].steps.find((step) => step.run?.includes('test:ui'))
  assert.match(adminUiStep.if, /steps\.scope\.outputs\.admin_e2e == '1'/)

  const rootTestsStep = ci.jobs['test-legs'].steps.find((step) => step.name === 'Test deployment gate policy and root Turbo scope')
  for (const scriptTest of [
    'scripts/worker-components.test.mjs',
    'scripts/admin-components.test.mjs',
    'admin/scripts/run-tests.test.mjs',
  ]) {
    assert.ok(rootTestsStep.run.includes(scriptTest), `missing ${scriptTest} in root CI test step`)
  }
  const passKeyStep = ci.jobs['test-legs'].steps.find((step) => step.id === 'suite')
  assert.equal(passKeyStep.env.AFFECTED_WORKER_COMPONENTS, '${{ steps.scope.outputs.affected_worker_components }}')
  assert.equal(passKeyStep.env.AFFECTED_ADMIN_COMPONENTS, '${{ steps.scope.outputs.affected_admin_components }}')
  const runLegStep = ci.jobs['test-legs'].steps.find((step) => step.name === 'Run this leg')
  assert.equal(runLegStep.env.AFFECTED_WORKER_COMPONENTS, '${{ steps.scope.outputs.affected_worker_components }}')
  assert.equal(runLegStep.env.AFFECTED_ADMIN_COMPONENTS, '${{ steps.scope.outputs.affected_admin_components }}')
  const migrateStep = ci.jobs['test-legs'].steps.find((step) => step.name === 'Apply database migrations')
  assert.match(migrateStep.if, /matrix\.group != 'admin-unit'/)

  assert.equal(ci.jobs.test.name, 'Test')
  assert.deepEqual(ci.jobs.test.needs, ['scope', 'prepare-api-tests', 'api-shards', 'worker-shards', 'test-legs'])
  assert.equal(ci.jobs.test.if, 'always()')
  assert.ok(ci.jobs.test.steps.some((step) => step.run?.includes('--verify-test-gate')))
  for (const id of API_COMPONENT_IDS) {
    const slug = componentOutputSlug(id)
    const saveStep = ci.jobs.test.steps.find((step) => step.uses === 'actions/cache/save@v4' && step.with?.path === `.turbo/api-pass/${id}`)
    assert.ok(saveStep, `missing per-component cache save for ${id}`)
    assert.equal(saveStep.with.key, `\${{ steps.verify.outputs.save_${slug} }}`)
    assert.match(saveStep.if, /github\.event_name != 'schedule'/)
  }
  for (const id of WORKER_COMPONENT_IDS) {
    const slug = componentOutputSlug(id)
    const saveStep = ci.jobs.test.steps.find((step) => step.uses === 'actions/cache/save@v4' && step.with?.path === `.turbo/worker-pass/${id}`)
    assert.ok(saveStep, `missing per-component worker cache save for ${id}`)
    assert.equal(saveStep.with.key, `\${{ steps.verify.outputs.save_worker_${slug} }}`)
    assert.match(saveStep.if, /github\.event_name != 'schedule'/)
  }
})

test('a prepared shard requires a database before it can report a pass', () => {
  const script = fileURLToPath(new URL('./ci-tests.mjs', import.meta.url))
  const child = spawnSync(process.execPath, [script, '--prepared-api-shard'], {
    env: { ...process.env, CI_API_COMPONENT: 'finance', CI_TEST_SHARD: '1/2', DATABASE_URL: '' }, encoding: 'utf8',
  })
  assert.equal(child.status, 1)
  assert.match(child.stderr, /DATABASE_URL is required/)
})

test('component pass keys are deterministic across real repo files and isolate single-domain edits', () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const fileHashes = collectRepositoryFileHashes({ cwd: repoRoot })
  const baseline = computeApiComponentPassKeys({ entries: fileHashes })
  const repeat = computeApiComponentPassKeys({ entries: fileHashes })

  assert.deepEqual(baseline, repeat)
  for (const id of API_COMPONENT_IDS) {
    assert.match(baseline[id], new RegExp(`^api-comp-v1-${id}-[0-9a-f]{64}$`))
  }

  // Changing an isolated finance route changes ONLY finance's pass key.
  const financeOnly = new Map(fileHashes)
  financeOnly.set('api/src/routes/finance.ts', 'deadbeef'.repeat(5))
  const updatedFinance = computeApiComponentPassKeys({ entries: financeOnly })
  assert.notEqual(updatedFinance.finance, baseline.finance)
  for (const id of API_COMPONENT_IDS) {
    if (id !== 'finance') assert.equal(updatedFinance[id], baseline[id], `${id} pass key must stay identical`)
  }

  // Changing a shared CI harness input invalidates every component's pass key.
  for (const sharedFile of SHARED_API_CI_HARNESS_INPUTS) {
    const mutated = new Map(fileHashes)
    mutated.set(sharedFile, 'cafebabe'.repeat(5))
    const updatedAll = computeApiComponentPassKeys({ entries: mutated })
    for (const id of API_COMPONENT_IDS) {
      assert.notEqual(updatedAll[id], baseline[id], `${sharedFile} must invalidate ${id}`)
    }
  }
})

test('worker component pass keys are deterministic and isolate unit, db, and harness inputs', () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const fileHashes = collectRepositoryFileHashes({ cwd: repoRoot })
  const baseline = computeWorkerComponentPassKeys({ entries: fileHashes })
  const repeat = computeWorkerComponentPassKeys({ entries: fileHashes })

  assert.deepEqual(baseline, repeat)
  for (const id of WORKER_COMPONENT_IDS) {
    assert.match(baseline[id], new RegExp(`^worker-comp-v1-${id}-[0-9a-f]{64}$`))
  }
  assert.equal(workerComponentPassKey('unit-runtime', { entries: fileHashes }), baseline['unit-runtime'])

  // Changing an isolated unit-tools file invalidates ONLY unit-tools.
  const toolsOnly = new Map(fileHashes)
  toolsOnly.set('worker/src/evaluation/tool-groups/scoring.ts', '1'.repeat(40))
  const updatedTools = computeWorkerComponentPassKeys({ entries: toolsOnly })
  assert.notEqual(updatedTools['unit-tools'], baseline['unit-tools'])
  for (const id of WORKER_COMPONENT_IDS) {
    if (id !== 'unit-tools') assert.equal(updatedTools[id], baseline[id], `${id} must stay identical`)
  }

  // Changing a db-boards test file invalidates ONLY db-boards.
  const boardsOnly = new Map(fileHashes)
  boardsOnly.set('worker/test/db/board-issue-triage.test.ts', '2'.repeat(40))
  const updatedBoards = computeWorkerComponentPassKeys({ entries: boardsOnly })
  assert.notEqual(updatedBoards['db-boards'], baseline['db-boards'])
  for (const id of WORKER_COMPONENT_IDS) {
    if (id !== 'db-boards') assert.equal(updatedBoards[id], baseline[id], `${id} must stay identical`)
  }

  // Changing a unit-runtime test matching loop-* glob invalidates ONLY unit-runtime.
  const loopUnitTest = new Map(fileHashes)
  loopUnitTest.set('worker/src/run/loop-budget.test.ts', '3'.repeat(40))
  const updatedLoopTest = computeWorkerComponentPassKeys({ entries: loopUnitTest })
  assert.notEqual(updatedLoopTest['unit-runtime'], baseline['unit-runtime'])
  for (const id of WORKER_COMPONENT_IDS) {
    if (id !== 'unit-runtime') assert.equal(updatedLoopTest[id], baseline[id], `${id} must stay identical`)
  }

  // Changing api/prisma/schema.prisma invalidates all 6 db-* components without invalidating unit-*.
  const schemaOnly = new Map(fileHashes)
  schemaOnly.set('api/prisma/schema.prisma', '4'.repeat(40))
  const updatedSchema = computeWorkerComponentPassKeys({ entries: schemaOnly })
  for (const id of WORKER_DB_COMPONENT_IDS) {
    assert.notEqual(updatedSchema[id], baseline[id], `schema change must invalidate ${id}`)
  }
  for (const id of WORKER_UNIT_COMPONENT_IDS) {
    assert.equal(updatedSchema[id], baseline[id], `schema change must not invalidate ${id}`)
  }

  for (const sharedFile of SHARED_WORKER_CI_HARNESS_INPUTS) {
    const mutated = new Map(fileHashes)
    mutated.set(sharedFile, '5'.repeat(40))
    const updatedAll = computeWorkerComponentPassKeys({ entries: mutated })
    for (const id of WORKER_COMPONENT_IDS) {
      assert.notEqual(updatedAll[id], baseline[id], `${sharedFile} must invalidate ${id}`)
    }
  }

  assert.deepEqual(affectedWorkerComponentsForSingleFile('worker/src/evaluation/tool-groups/scoring.ts'), ['unit-tools'])
  assert.deepEqual(affectedWorkerComponentsForSingleFile('worker/test/db/board-issue-triage.test.ts'), ['db-boards'])
  assert.deepEqual(affectedWorkerComponentsForSingleFile('api/prisma/schema.prisma'), WORKER_DB_COMPONENT_IDS)
  assert.deepEqual(affectedWorkerComponentsForSingleFile('docs/standards/testing.md'), [])
})

test('admin component pass keys track reverse-import dependencies and isolate single-domain edits', async (t) => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const fileHashes = collectRepositoryFileHashes({ cwd: repoRoot })
  const baseline = computeAdminComponentPassKeys({ cwd: repoRoot, entries: fileHashes })
  const repeat = computeAdminComponentPassKeys({ cwd: repoRoot, entries: fileHashes })

  assert.deepEqual(baseline, repeat)
  for (const id of ADMIN_COMPONENT_IDS) {
    assert.match(baseline[id], new RegExp(`^admin-comp-v1-${id}-[0-9a-f]{64}$`))
  }
  assert.equal(adminComponentPassKey('finance-clients', { cwd: repoRoot, entries: fileHashes }), baseline['finance-clients'])

  // Isolated single-domain edit invalidates ONLY finance-clients.
  const financeOnly = new Map(fileHashes)
  financeOnly.set('admin/src/facades/finance-cash/api.ts', '1'.repeat(40))
  const updatedFinance = computeAdminComponentPassKeys({ cwd: repoRoot, entries: financeOnly })
  assert.notEqual(updatedFinance['finance-clients'], baseline['finance-clients'])
  for (const id of ADMIN_COMPONENT_IDS) {
    if (id !== 'finance-clients') assert.equal(updatedFinance[id], baseline[id], `${id} must stay identical`)
  }

  // Shared transitive dependency imported across all 6 domains invalidates every admin component.
  const sharedUtil = new Map(fileHashes)
  sharedUtil.set('admin/src/lib/blob-cache.ts', '2'.repeat(40))
  const updatedSharedUtil = computeAdminComponentPassKeys({ cwd: repoRoot, entries: sharedUtil })
  for (const id of ADMIN_COMPONENT_IDS) {
    assert.notEqual(updatedSharedUtil[id], baseline[id], `blob-cache.ts must invalidate ${id}`)
  }

  // UI-only tests and pure docs leave every admin unit component pass key identical.
  const nonUnit = new Map(fileHashes)
  nonUnit.set('admin/test/finance-drafts-ui.test.tsx', '3'.repeat(40))
  nonUnit.set('docs/standards/testing.md', '4'.repeat(40))
  assert.deepEqual(computeAdminComponentPassKeys({ cwd: repoRoot, entries: nonUnit }), baseline)

  for (const sharedFile of SHARED_ADMIN_CI_HARNESS_INPUTS) {
    const mutated = new Map(fileHashes)
    mutated.set(sharedFile, '5'.repeat(40))
    const updatedAll = computeAdminComponentPassKeys({ cwd: repoRoot, entries: mutated })
    for (const id of ADMIN_COMPONENT_IDS) {
      assert.notEqual(updatedAll[id], baseline[id], `${sharedFile} must invalidate ${id}`)
    }
  }

  assert.deepEqual(
    affectedAdminComponentsForSingleFile('admin/src/facades/finance-cash/api.ts', { cwd: repoRoot }),
    ['finance-clients'],
  )
  assert.deepEqual(
    affectedAdminComponentsForSingleFile('admin/src/lib/blob-cache.ts', { cwd: repoRoot }),
    ADMIN_COMPONENT_IDS,
  )

  // Transitive reverse-import graph in an isolated workspace hashes indirect modules into importing components.
  const workspace = await mkdtemp(join(tmpdir(), 'nessie-admin-pass-keys-'))
  t.after(() => rm(workspace, { recursive: true, force: true }))
  await mkdir(join(workspace, 'admin/src/facades/finance-cash'), { recursive: true })
  await mkdir(join(workspace, 'admin/test'), { recursive: true })
  await writeFile(join(workspace, 'admin/src/facades/finance-cash/leaf.ts'), 'export const leaf = 1\n')
  await writeFile(
    join(workspace, 'admin/src/facades/finance-cash/wrapper.ts'),
    "import { leaf } from './leaf'\nexport const wrapped = leaf\n",
  )
  await writeFile(
    join(workspace, 'admin/test/agent-uses-cash.test.ts'),
    "import { wrapped } from '../src/facades/finance-cash/wrapper'\nvoid wrapped\n",
  )
  const firstWorkspace = computeAdminComponentPassKeys({ cwd: workspace, memoize: false })
  await writeFile(join(workspace, 'admin/src/facades/finance-cash/leaf.ts'), 'export const leaf = 2\n')
  const secondWorkspace = computeAdminComponentPassKeys({ cwd: workspace, memoize: false })
  assert.notEqual(secondWorkspace['finance-clients'], firstWorkspace['finance-clients'])
  assert.notEqual(secondWorkspace['conversations-agents'], firstWorkspace['conversations-agents'])
  for (const id of ['shell-nav', 'knowledge-projects', 'settings-ops', 'platform-i18n']) {
    assert.equal(secondWorkspace[id], firstWorkspace[id], `${id} must stay identical`)
  }
})

test('component leg pass keys and execution dispatch worker-unit, worker-db, and admin-unit cleanly', async () => {
  assert.deepEqual(resolveSelectedWorkerComponents('worker-unit', undefined), WORKER_UNIT_COMPONENT_IDS)
  assert.deepEqual(resolveSelectedWorkerComponents('worker-unit', ''), WORKER_UNIT_COMPONENT_IDS)
  assert.deepEqual(resolveSelectedWorkerComponents('worker-unit', '["db-boards","unit-runtime"]'), ['unit-runtime'])
  assert.deepEqual(resolveSelectedWorkerComponents('worker-unit', '["db-boards"]'), [])
  assert.deepEqual(resolveSelectedWorkerComponents('worker-db', '["unit-runtime","db-comms"]'), ['db-comms'])
  assert.throws(() => resolveSelectedWorkerComponents('worker-unit', '["unknown"]'), /Unknown worker component/)

  assert.deepEqual(resolveSelectedAdminComponents(undefined), ADMIN_COMPONENT_IDS)
  assert.deepEqual(resolveSelectedAdminComponents('["finance-clients","shell-nav"]'), ['shell-nav', 'finance-clients'])
  assert.deepEqual(resolveSelectedAdminComponents('[]'), [])
  assert.throws(() => resolveSelectedAdminComponents('["unknown"]'), /Unknown admin component/)

  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const baselineEntries = collectRepositoryFileHashes({ cwd: repoRoot })
  const baseUnitKey = computeComponentLegPassKey({
    leg: 'worker-unit',
    shard: '1/4',
    env: { AFFECTED_WORKER_COMPONENTS: '["unit-runtime"]' },
    cwd: repoRoot,
    entries: baselineEntries,
  })
  assert.match(baseUnitKey, /^[0-9a-f]{64}$/)

  // Changing db-boards or unit-tools never invalidates unit-runtime's worker-unit pass key.
  const mutatedUnselected = new Map(baselineEntries)
  mutatedUnselected.set('worker/test/db/board-issue-triage.test.ts', 'a'.repeat(40))
  mutatedUnselected.set('worker/src/evaluation/tool-groups/scoring.ts', 'b'.repeat(40))
  assert.equal(
    computeComponentLegPassKey({
      leg: 'worker-unit',
      shard: '1/4',
      env: { AFFECTED_WORKER_COMPONENTS: '["unit-runtime"]' },
      cwd: repoRoot,
      entries: mutatedUnselected,
    }),
    baseUnitKey,
  )
  assert.notEqual(
    computeComponentLegPassKey({
      leg: 'worker-unit',
      shard: '2/4',
      env: { AFFECTED_WORKER_COMPONENTS: '["unit-runtime"]' },
      cwd: repoRoot,
      entries: baselineEntries,
    }),
    baseUnitKey,
  )
  assert.equal(
    computeComponentLegPassKey({
      leg: 'worker-unit',
      shard: '1/4',
      env: { AFFECTED_WORKER_COMPONENTS: '["db-boards"]' },
      cwd: repoRoot,
      entries: baselineEntries,
    }),
    '',
  )
  assert.throws(
    () => computeComponentLegPassKey({ leg: 'admin-unit', shard: '1/2', cwd: repoRoot, entries: baselineEntries }),
    /cannot be sharded/,
  )

  const recordCalls = () => {
    const turboCalls = []
    const spawnCalls = []
    const run = async (args, childEnv) => { turboCalls.push({ args, childEnv }) }
    const spawnImpl = (execPath, args, options) => {
      spawnCalls.push({ execPath, args, options })
      return {
        on(event, handler) {
          if (event === 'close') setImmediate(() => handler(0))
          return this
        },
      }
    }
    return { turboCalls, spawnCalls, run, spawnImpl }
  }

  // Empty leg runs nothing.
  const emptyRec = recordCalls()
  assert.equal(await runComponentLeg({
    leg: 'worker-unit',
    shard: '1/4',
    env: { ...env, AFFECTED_WORKER_COMPONENTS: '["db-boards"]' },
    repoRoot: '/repo',
    run: emptyRec.run,
    spawnImpl: emptyRec.spawnImpl,
  }), false)
  assert.equal(emptyRec.turboCalls.length, 0)
  assert.equal(emptyRec.spawnCalls.length, 0)

  // worker-unit builds worker + local-inference-host and deletes DATABASE_URL from child env.
  const unitRec = recordCalls()
  assert.equal(await runComponentLeg({
    leg: 'worker-unit',
    shard: '1/4',
    env: { ...env, TURBO_CONCURRENCY: '2', AFFECTED_WORKER_COMPONENTS: '["unit-runtime","db-boards"]' },
    repoRoot: '/repo',
    run: unitRec.run,
    spawnImpl: unitRec.spawnImpl,
  }), true)
  assert.deepEqual(unitRec.turboCalls[0].args, [
    'build', '--concurrency=2', '--filter=@nessie/worker...', '--filter=@nessie/local-inference-host...',
  ])
  assert.equal(unitRec.spawnCalls.length, 1)
  assert.equal(unitRec.spawnCalls[0].args[1], 'unit-runtime')
  assert.equal(unitRec.spawnCalls[0].args[2], '--shard=1/4')
  assert.equal('DATABASE_URL' in unitRec.spawnCalls[0].options.env, false)

  // worker-db preserves DATABASE_URL and runs selected db-* sequentially.
  const dbRec = recordCalls()
  await assert.rejects(
    runComponentLeg({ leg: 'worker-db', shard: '1/4', env: { DATABASE_URL: '' }, repoRoot: '/repo' }),
    /DATABASE_URL is required/,
  )
  assert.equal(await runComponentLeg({
    leg: 'worker-db',
    shard: '2/4',
    env: { ...env, AFFECTED_WORKER_COMPONENTS: '["unit-runtime","db-comms","db-boards"]' },
    repoRoot: '/repo',
    run: dbRec.run,
    spawnImpl: dbRec.spawnImpl,
  }), true)
  assert.equal(dbRec.spawnCalls.length, 2)
  assert.deepEqual(dbRec.spawnCalls.map((c) => c.args.slice(1)), [
    ['db-comms', '--shard=2/4'],
    ['db-boards', '--shard=2/4'],
  ])
  assert.equal(dbRec.spawnCalls[0].options.env.DATABASE_URL, env.DATABASE_URL)

  // admin-unit builds @nessie/admin^... and runs scripts/run-tests.mjs inside admin/ without DATABASE_URL.
  const adminRec = recordCalls()
  assert.equal(await runComponentLeg({
    leg: 'admin-unit',
    env: { ...env, AFFECTED_ADMIN_COMPONENTS: '["finance-clients","shell-nav"]' },
    repoRoot: '/repo',
    run: adminRec.run,
    spawnImpl: adminRec.spawnImpl,
  }), true)
  assert.deepEqual(adminRec.turboCalls[0].args, ['build', '--concurrency=2', '--filter=@nessie/admin^...'])
  assert.equal(adminRec.spawnCalls.length, 1)
  assert.deepEqual(adminRec.spawnCalls[0].args, [
    'scripts/run-tests.mjs', 'unit', '--component=shell-nav,finance-clients',
  ])
  assert.ok(adminRec.spawnCalls[0].options.cwd.endsWith('admin'))
  assert.equal('DATABASE_URL' in adminRec.spawnCalls[0].options.env, false)
})

test('non-git working-tree fallback computes deterministic pass keys without Postgres', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-pass-keys-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'api/src/routes'), { recursive: true })
  await writeFile(join(root, 'api/src/routes/finance.ts'), 'export const a = 1\n')
  await writeFile(join(root, 'api/src/routes/boards.ts'), 'export const b = 1\n')
  await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')

  const first = computeApiComponentPassKeys({ cwd: root })
  assert.equal(apiComponentPassKey('finance', { cwd: root }), first.finance)
  await writeFile(join(root, 'api/src/routes/finance.ts'), 'export const a = 2\n')
  const second = computeApiComponentPassKeys({ cwd: root })
  assert.notEqual(second.finance, first.finance)
  assert.equal(second['work-boards'], first['work-boards'])
})

test('dynamic shard matrix emits 2 shards per uncached component and bypasses cache on schedule/dispatch', () => {
  const keys = computeApiComponentPassKeys({
    entries: [['api/src/routes/finance.ts', '1'.repeat(40)], ['api/src/routes/boards.ts', '2'.repeat(40)]],
  })

  const single = buildApiShardMatrix({
    affectedComponents: ['finance'],
    passKeys: keys,
    cacheHits: { finance: false },
  })
  assert.equal(single.hasShards, true)
  assert.deepEqual(single.cachedComponents, [])
  assert.deepEqual(single.uncachedComponents, ['finance'])
  assert.deepEqual(single.matrix.include, [
    { component: 'finance', shard: '1/2', shard_slug: '1-of-2', pass_key: keys.finance },
    { component: 'finance', shard: '2/2', shard_slug: '2-of-2', pass_key: keys.finance },
  ])

  const allCached = buildApiShardMatrix({
    affectedComponents: ['finance', 'work-boards'],
    passKeys: keys,
    cacheHits: { finance: true, 'work-boards': true },
    bypassCache: false,
  })
  assert.equal(allCached.hasShards, false)
  assert.deepEqual(allCached.cachedComponents, ['work-boards', 'finance'])
  assert.deepEqual(allCached.matrix.include, [])

  const bypassed = buildApiShardMatrix({
    affectedComponents: API_COMPONENT_IDS,
    passKeys: keys,
    cacheHits: Object.fromEntries(API_COMPONENT_IDS.map((id) => [id, true])),
    bypassCache: true,
  })
  assert.equal(bypassed.hasShards, true)
  assert.equal(bypassed.cachedComponents.length, 0)
  assert.equal(bypassed.matrix.include.length, API_COMPONENT_IDS.length * API_SHARDS_PER_COMPONENT)

  assert.equal(shouldBypassApiPassCache({ GITHUB_EVENT_NAME: 'schedule' }), true)
  assert.equal(shouldBypassApiPassCache({ GITHUB_EVENT_NAME: 'workflow_dispatch' }), true)
  assert.equal(shouldBypassApiPassCache({ GITHUB_EVENT_NAME: 'workflow_dispatch', CI_FORCE_FULL: 'false' }), false)
  assert.equal(shouldBypassApiPassCache({ GITHUB_EVENT_NAME: 'push' }), false)
  assert.equal(shouldBypassApiPassCache({ GITHUB_EVENT_NAME: 'push', CI_BYPASS_API_CACHE: 'true' }), true)
})

test('Test gate fails closed unless every affected component passed both shards or hit allowed cache', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nessie-gate-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const receiptsDir = join(dir, 'receipts')
  const markersDir = join(dir, 'markers')
  const keys = computeApiComponentPassKeys({ entries: [['api/src/routes/finance.ts', '1'.repeat(40)]] })
  const sha = 'a'.repeat(40)

  writeApiShardReceipt({ outDir: receiptsDir, componentId: 'finance', shard: '1/2', passKey: keys.finance, sha })
  assert.throws(() => verifyApiTestGate({
    scopeResult: 'success',
    preparedResult: 'success',
    apiShardsResult: 'success',
    testLegsResult: 'success',
    hasShards: 'true',
    affectedComponents: ['finance'],
    componentPassKeys: keys,
    shardReceiptsDir: receiptsDir,
    sha,
  }), /Missing API shard verification receipt for finance \(2\/2\)/)

  writeApiShardReceipt({ outDir: receiptsDir, componentId: 'finance', shard: '2/2', passKey: keys.finance, sha })
  const ok = verifyApiTestGate({
    scopeResult: 'success',
    preparedResult: 'success',
    apiShardsResult: 'success',
    testLegsResult: 'success',
    hasShards: 'true',
    affectedComponents: ['finance', 'agents'],
    cachedComponents: ['agents'],
    componentPassKeys: keys,
    shardReceiptsDir: receiptsDir,
    sha,
    passMarkersDir: markersDir,
  })
  assert.deepEqual(ok.freshlyVerified, ['finance'])
  assert.deepEqual(ok.saveKeys, { finance: keys.finance })
  assert.equal(existsSync(join(markersDir, 'finance', 'passed')), true)

  assert.throws(() => verifyApiTestGate({
    scopeResult: 'success',
    preparedResult: 'success',
    apiShardsResult: 'success',
    testLegsResult: 'success',
    hasShards: 'true',
    affectedComponents: ['finance'],
    cachedComponents: ['finance'],
    bypassCache: true,
    componentPassKeys: keys,
    shardReceiptsDir: receiptsDir,
    sha,
  }), /forbidden when cache bypass is active/)

  assert.throws(() => verifyApiTestGate({
    scopeResult: 'success',
    preparedResult: 'success',
    apiShardsResult: 'skipped',
    testLegsResult: 'success',
    hasShards: 'true',
    affectedComponents: ['finance'],
    componentPassKeys: keys,
    shardReceiptsDir: receiptsDir,
    sha,
  }), /API shards job did not succeed/)
})

test('component shard runner uses shell: false and resolveTurboEnv preserves local cache & test force invariant', async () => {
  const command = buildApiComponentCommand({ componentId: 'finance', shard: '1/2', repoRoot: '/repo' })
  assert.equal(command.executable, process.execPath)
  assert.equal(command.args[1], 'finance')
  assert.equal(command.args[2], '--shard=1/2')

  const calls = []
  await runApiComponentShard({
    componentId: 'finance',
    shard: '2/2',
    env: { ...env },
    repoRoot: '/repo',
    spawnImpl: (execPath, args, options) => {
      calls.push({ execPath, args, options })
      return {
        on(event, handler) {
          if (event === 'close') setImmediate(() => handler(0))
          return this
        },
      }
    },
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.shell, false)
  assert.deepEqual(calls[0].args.slice(1), ['finance', '--shard=2/2'])

  const localBuild = resolveTurboEnv(['build'], {})
  assert.equal(localBuild.TURBO_CACHE_DIR, join(homedir(), '.nessie', 'turbo-cache'))
  assert.equal(localBuild.TURBO_FORCE, undefined)

  const localTest = resolveTurboEnv(['test'], {})
  assert.equal(localTest.TURBO_CACHE_DIR, join(homedir(), '.nessie', 'turbo-cache'))
  assert.equal(localTest.TURBO_FORCE, 'true')

  const ciTest = resolveTurboEnv(['test'], { CI: 'true' })
  assert.equal(ciTest.TURBO_CACHE_DIR, undefined)
  assert.equal(ciTest.TURBO_FORCE, undefined)
})

test('prepared worker shard matrix, runner env isolation, receipts, and gate checks fail closed', async (t) => {
  const keys = computeWorkerComponentPassKeys({
    entries: [['worker/src/run/execute/prompt.ts', '1'.repeat(40)]],
  })

  const mixed = buildWorkerShardMatrix({
    affectedComponents: ['unit-runtime', 'db-orchestration'],
    passKeys: keys,
    cacheHits: { 'unit-runtime': true, 'db-orchestration': false },
  })
  assert.equal(mixed.hasShards, true)
  assert.equal(mixed.hasDbShards, true)
  assert.deepEqual(mixed.cachedComponents, ['unit-runtime'])
  assert.deepEqual(mixed.uncachedComponents, ['db-orchestration'])
  assert.equal(mixed.matrix.include.length, workerShardsForComponent('db-orchestration'))
  assert.deepEqual(mixed.matrix.include[0], {
    component: 'db-orchestration',
    shard: `1/${workerShardsForComponent('db-orchestration')}`,
    shard_slug: `1-of-${workerShardsForComponent('db-orchestration')}`,
    pass_key: keys['db-orchestration'],
    requires_db: true,
  })

  const unitOnly = buildWorkerShardMatrix({
    affectedComponents: ['unit-runtime'],
    passKeys: keys,
    cacheHits: { 'unit-runtime': false },
  })
  assert.equal(unitOnly.hasShards, true)
  assert.equal(unitOnly.hasDbShards, false)
  assert.equal(unitOnly.matrix.include[0].requires_db, false)

  const cmd = buildWorkerComponentCommand({ componentId: 'db-boards', shard: '1/2', repoRoot: '/repo' })
  assert.equal(cmd.executable, process.execPath)
  assert.equal(cmd.args[1], 'db-boards')
  assert.equal(cmd.args[2], '--shard=1/2')

  await assert.rejects(
    runWorkerComponentShard({ componentId: 'db-boards', shard: '1/2', env: { DATABASE_URL: '' }, repoRoot: '/repo' }),
    /DATABASE_URL is required/,
  )

  const calls = []
  const fakeSpawn = (execPath, args, options) => {
    calls.push({ execPath, args, options })
    return {
      on(event, handler) {
        if (event === 'close') setImmediate(() => handler(0))
        return this
      },
    }
  }
  await runWorkerComponentShard({
    componentId: 'unit-runtime',
    shard: '1/2',
    env: { ...env },
    repoRoot: '/repo',
    spawnImpl: fakeSpawn,
  })
  await runWorkerComponentShard({
    componentId: 'db-boards',
    shard: '2/2',
    env: { ...env },
    repoRoot: '/repo',
    spawnImpl: fakeSpawn,
  })
  assert.equal(calls.length, 2)
  assert.equal('DATABASE_URL' in calls[0].options.env, false)
  assert.equal(calls[1].options.env.DATABASE_URL, env.DATABASE_URL)

  const dir = await mkdtemp(join(tmpdir(), 'nessie-worker-gate-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const workerReceiptsDir = join(dir, 'worker-receipts')
  const workerMarkersDir = join(dir, 'worker-markers')
  const sha = 'b'.repeat(40)

  assert.throws(() => writeWorkerShardReceipt({
    outDir: workerReceiptsDir,
    componentId: 'db-boards',
    shard: '1/4',
    passKey: keys['db-boards'],
    sha,
  }), /expected 2/)

  writeWorkerShardReceipt({
    outDir: workerReceiptsDir,
    componentId: 'db-boards',
    shard: '1/2',
    passKey: keys['db-boards'],
    sha,
  })
  assert.throws(() => verifyApiTestGate({
    scopeResult: 'success',
    preparedResult: 'success',
    apiShardsResult: 'skipped',
    workerShardsResult: 'success',
    testLegsResult: 'success',
    hasShards: 'false',
    hasWorkerShards: 'true',
    affectedComponents: [],
    affectedWorkerComponents: ['db-boards'],
    workerComponentPassKeys: keys,
    workerShardReceiptsDir: workerReceiptsDir,
    sha,
  }), /Missing worker shard verification receipt for db-boards \(2\/2\)/)

  assert.throws(() => verifyApiTestGate({
    scopeResult: 'success',
    preparedResult: 'success',
    apiShardsResult: 'skipped',
    workerShardsResult: 'failure',
    testLegsResult: 'success',
    hasShards: 'false',
    hasWorkerShards: 'true',
    affectedComponents: [],
    affectedWorkerComponents: ['db-boards'],
    workerComponentPassKeys: keys,
    workerShardReceiptsDir: workerReceiptsDir,
    sha,
  }), /worker shards job did not succeed/i)

  writeWorkerShardReceipt({
    outDir: workerReceiptsDir,
    componentId: 'db-boards',
    shard: '2/2',
    passKey: keys['db-boards'],
    sha,
  })
  const ok = verifyApiTestGate({
    scopeResult: 'success',
    preparedResult: 'success',
    apiShardsResult: 'skipped',
    workerShardsResult: 'success',
    testLegsResult: 'success',
    hasShards: 'false',
    hasWorkerShards: 'true',
    affectedComponents: [],
    affectedWorkerComponents: ['db-boards', 'unit-runtime'],
    cachedWorkerComponents: ['unit-runtime'],
    workerComponentPassKeys: keys,
    workerShardReceiptsDir: workerReceiptsDir,
    workerPassMarkersDir: workerMarkersDir,
    sha,
  })
  assert.deepEqual(ok.freshlyVerifiedWorker, ['db-boards'])
  assert.deepEqual(ok.saveWorkerKeys, { 'db-boards': keys['db-boards'] })
  assert.equal(existsSync(join(workerMarkersDir, 'db-boards', 'passed')), true)
})

function parseBuilderellaTomlRecipes(text) {
  const recipes = new Map()
  let currentRecipe = null
  let currentStep = null
  let arrayKey = null
  let arrayTarget = null

  const unquote = (raw) => {
    const trimmed = raw.trim()
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) return JSON.parse(trimmed)
    return trimmed
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue

    if (arrayTarget) {
      if (line === ']') {
        arrayKey = null
        arrayTarget = null
      } else {
        const cleaned = line.replace(/,\s*(?:#.*)?$/, '')
        if (cleaned) arrayTarget.push(unquote(cleaned))
      }
      continue
    }

    const recipeMatch = /^\[recipes\.([a-z0-9_-]+)\]$/.exec(line)
    if (recipeMatch) {
      currentStep = null
      currentRecipe = { name: recipeMatch[1], steps: [] }
      recipes.set(currentRecipe.name, currentRecipe)
      continue
    }
    const stepMatch = /^\[\[recipes\.([a-z0-9_-]+)\.steps\]\]$/.exec(line)
    if (stepMatch) {
      currentRecipe = recipes.get(stepMatch[1])
      currentStep = {}
      currentRecipe.steps.push(currentStep)
      continue
    }
    if (/^\[/.test(line)) {
      currentRecipe = /^\[recipes\.([a-z0-9_-]+)\./.test(line) ? recipes.get(RegExp.$1) : null
      currentStep = null
      continue
    }

    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    const value = line.slice(eq + 1).trim()
    const target = currentStep ?? currentRecipe
    if (!target) continue

    if (value === '[') {
      arrayKey = key
      arrayTarget = []
      target[arrayKey] = arrayTarget
    } else if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim()
      target[key] = inner ? inner.split(',').map((item) => unquote(item)) : []
    } else {
      target[key] = unquote(value)
    }
  }
  return recipes
}

test('builderella.toml defines portable component recipes with valid literal existing inputs', async () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const raw = await readFile(new URL('../builderella.toml', import.meta.url), 'utf8')
  const recipes = parseBuilderellaTomlRecipes(raw)

  const expected = [
    'lint',
    'admin-build',
    'admin-typecheck',
    'admin-unit-test',
    ...ADMIN_COMPONENT_IDS.map((id) => `admin-test-${id}`),
    'worker-build',
    'worker-test',
    ...WORKER_COMPONENT_IDS.map((id) => `worker-test-${id}`),
    'api-build',
    'api-typecheck',
    ...API_COMPONENT_IDS.map((id) => `api-test-${id}`),
  ]
  for (const name of expected) {
    assert.ok(recipes.has(name), `missing builderella recipe ${name}`)
    const recipe = recipes.get(name)
    assert.deepEqual(recipe.hosts, ['any'], `${name} must declare hosts = ["any"]`)
    assert.ok(Array.isArray(recipe.inputs) && recipe.inputs.length >= 1 && recipe.inputs.length <= 128,
      `${name} must declare 1..128 literal inputs (found ${recipe.inputs?.length})`)

    const seen = new Set()
    for (const input of recipe.inputs) {
      assert.equal(seen.has(input), false, `${name} duplicate input ${input}`)
      seen.add(input)
      assert.doesNotMatch(input, /[*?[\]\\]/, `${name} input ${input} must be literal without globs/backslashes`)
      assert.equal(input.endsWith('/'), false, `${name} input ${input} must not have trailing slash`)
      assert.equal(input.startsWith('/'), false, `${name} input ${input} must be relative`)
      assert.equal(existsSync(join(repoRoot, input)), true, `${name} declared input ${input} does not exist`)
    }
    const sorted = [...recipe.inputs].sort()
    for (let index = 0; index < sorted.length; index += 1) {
      for (let other = index + 1; other < sorted.length; other += 1) {
        const prefix = `${posix.normalize(sorted[index])}/`
        assert.equal(sorted[other].startsWith(prefix), false,
          `${name} overlapping inputs ${sorted[index]} and ${sorted[other]}`)
      }
    }

    const runs = recipe.steps.map((step) => step.run).filter(Boolean)
    assert.ok(runs.length > 0, `${name} must define runnable steps`)
    for (const cmd of runs) {
      assert.doesNotMatch(cmd, /&&|\|\|/, `${name} step "${cmd}" must be cross-platform without bash-only &&/||`)
    }
  }

  for (const id of API_COMPONENT_IDS) {
    const recipe = recipes.get(`api-test-${id}`)
    assert.ok(recipe.steps.some((step) => step.run === `pnpm --filter @nessie/api exec node scripts/run-api-component.mjs ${id}`),
      `api-test-${id} must invoke run-api-component.mjs ${id}`)
  }

  for (const id of WORKER_COMPONENT_IDS) {
    const recipe = recipes.get(`worker-test-${id}`)
    assert.equal(recipe.cpu, '4', `worker-test-${id} must declare cpu = 4`)
    assert.equal(recipe.memory, '8GiB', `worker-test-${id} must declare memory = "8GiB"`)
    assert.ok(recipe.steps.some((step) => step.run === `node worker/scripts/run-worker-component.mjs ${id}`),
      `worker-test-${id} must invoke run-worker-component.mjs ${id}`)
  }

  for (const id of ADMIN_COMPONENT_IDS) {
    const recipe = recipes.get(`admin-test-${id}`)
    assert.equal(recipe.cpu, '4', `admin-test-${id} must declare cpu = 4`)
    assert.equal(recipe.memory, '8GiB', `admin-test-${id} must declare memory = "8GiB"`)
    assert.ok(recipe.steps.some((step) => step.run === `node admin/scripts/run-tests.mjs unit --component=${id}`),
      `admin-test-${id} must invoke run-tests.mjs unit --component=${id}`)
  }
})

test('workspace installs survive a test script change and recheck dependency inputs and lifecycle hooks', async t => {
  const root = await mkdtemp(join(tmpdir(), 'workspace-install-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const manifest = { packageManager: 'pnpm@10.22.0', scripts: { test: 'node --test' } }
  async function inspect(value) {
    await writeFile(join(root, 'package.json'), JSON.stringify(value))
    return installedWorkspace(root, [{ path: root }])
  }
  const first = await inspect(manifest)
  assert.equal(first.cacheable, true)
  assert.deepEqual(first.paths, ['node_modules'])
  assert.deepEqual(await inspect({ ...manifest, scripts: { test: 'node --test other' } }), first)
  assert.notEqual((await inspect({ ...manifest, dependencies: { yaml: '2' } })).hash, first.hash)
  assert.equal((await inspect({ ...manifest, scripts: { prepare: 'node setup.mjs' } })).cacheable, false)
})

test('CI restores the same locked workspace that a successful cold install saves', async () => {
  const { runs } = parse(await readFile(new URL('../.github/actions/install-dependencies/action.yml', import.meta.url), 'utf8'))
  const restore = runs.steps.find(step => step.id === 'installed')
  const install = runs.steps.find(step => step.name === 'Install locked packages')
  const save = runs.steps.find(step => step.uses === 'actions/cache/save@v4')
  assert.equal(restore.with.path, save.with.path)
  assert.match(restore.with.key, /pnpm-lock\.yaml/)
  assert.match(restore.with.key, /steps\.platform\.outputs\.node/)
  assert.match(restore.if, /github\.event_name != 'schedule'/)
  assert.equal(restore.with['restore-keys'], undefined)
  assert.equal(install.if, "steps.installed.outputs.cache-hit != 'true'")
  assert.equal(save.with.key, '${{ steps.installed.outputs.cache-primary-key }}')
  assert.ok(runs.steps.indexOf(restore) < runs.steps.indexOf(install))
  assert.ok(runs.steps.indexOf(install) < runs.steps.indexOf(save))
})
