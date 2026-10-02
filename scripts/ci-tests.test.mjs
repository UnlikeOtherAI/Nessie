import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { TEST_LEGS, legPackages, packageScript, runLeg, runTests, shardedScript, testPlan, validateDatabases } from './ci-tests.mjs'
import { SERVING_LOGINS, FIXTURE_KEYS } from './protected-test-environment.mjs'
import { testDeadline, testProcess } from './ci-test-process.mjs'

const makeFixture = (name) => {
  const prefix = `ntci_${name}`
  const result = {
    NESSIE_TEST_DATABASE_ROLE_PREFIX: prefix, NESSIE_SCOPE_AUDIENCE: `nessie.test.ci.${name}`,
    NESSIE_SCOPE_SIGNING_KEY_ID: `ci-${name}`, NESSIE_SCOPE_SIGNING_KEY_FILE: resolve(tmpdir(), `${name}-signer`),
  }
  for (const [variable, role] of [...SERVING_LOGINS, ['MIGRATION_DATABASE_URL', 'migrator']]) {
    result[variable] = `postgresql://${prefix}_${role}:${'f'.repeat(32)}@localhost:5432/nessie_team_isolation_db_ci_${name}`
  }
  return result
}
const fixtures = { api: makeFixture('api'), worker: makeFixture('worker'),
  apiUoa: makeFixture('api_uoa'), workerUoa: makeFixture('worker_uoa') }
const env = { PATH: process.env.PATH,
  NESSIE_TEST_FIXTURE_FILE: resolve(tmpdir(), 'api-fixture.json'),
  NESSIE_TEST_UOA_FIXTURE_FILE: resolve(tmpdir(), 'api-uoa-fixture.json'),
  NESSIE_WORKER_TEST_FIXTURE_FILE: resolve(tmpdir(), 'worker-fixture.json'),
  NESSIE_WORKER_TEST_UOA_FIXTURE_FILE: resolve(tmpdir(), 'worker-uoa-fixture.json'), MIGRATION_DATABASE_URL: 'must-not-reach-builds',
  NESSIE_TEST_ADMIN_DATABASE_URL: 'must-not-reach-children', PGPASSWORD: 'must-not-reach-children' }
const graph = { tasks: [
  { package: '@nessie/api', task: 'test', command: 'node --test' },
  { package: '@nessie/worker', task: 'test', command: 'node --test' },
  { package: '@nessie/runtime', task: 'test', command: 'node --test' },
  { package: '@nessie/empty', task: 'test', command: '<NONEXISTENT>' },
  { package: '@nessie/runtime', task: 'build', command: 'tsc' },
] }

test('test process deadlines are bounded and never silently disabled', () => {
  assert.equal(testDeadline({}), 30 * 60_000)
  assert.equal(testDeadline({ CI_TEST_TIMEOUT_MS: '1000' }), 1000)
  for (const value of ['0', '-1', 'Infinity', 'NaN', '3600001', '', '1.5']) {
    assert.throws(() => testDeadline({ CI_TEST_TIMEOUT_MS: value }))
  }
})

test('a real stuck process and its descendant terminate as failure with no later heartbeat', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-deadline-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const heartbeat = join(directory, 'heartbeat')
  const grandchild = `import {writeFileSync} from 'node:fs';
    process.on('SIGTERM',()=>{});let counter=0;
    setInterval(()=>writeFileSync(process.env.HEARTBEAT,String(++counter)),20);`
  const child = `import {spawn} from 'node:child_process';
    process.on('SIGTERM',()=>{});
    spawn(process.execPath,['--input-type=module','-e',${JSON.stringify(grandchild)}],{stdio:'inherit'});
    setInterval(()=>{},1000);`
  await assert.rejects(testProcess(process.execPath, ['--input-type=module', '-e', child], {
    env: { ...process.env, HEARTBEAT: heartbeat, CI_TEST_TIMEOUT_MS: '1000' },
  }), { message: 'Test process exceeded its process deadline.' })
  const final = await readFile(heartbeat, 'utf8')
  await new Promise((done) => setTimeout(done, 100))
  assert.equal(await readFile(heartbeat, 'utf8'), final)
})

test('a real package script preserves its directory, quoted arguments and exit status on the host', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie test runner '))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'verify runner.mjs'), `
    import assert from 'node:assert/strict'
    import { delimiter, resolve } from 'node:path'
    import { realpath, writeFile } from 'node:fs/promises'
    assert.equal(process.argv[2], 'quoted value')
    assert.equal(await realpath(process.cwd()), await realpath(process.env.EXPECTED_DIRECTORY))
    assert.equal(process.env.PATH.split(delimiter)[0], process.env.EXPECTED_BIN_PATH)
    await writeFile('completed', 'yes')
    process.exitCode = Number(process.env.FIXTURE_EXIT_CODE)
  `)
  const childEnv = { ...process.env, EXPECTED_DIRECTORY: directory,
    EXPECTED_BIN_PATH: resolve(directory, 'node_modules/.bin'), FIXTURE_EXIT_CODE: '0' }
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
  assert.equal(plan.groups.reduce((sum, group) => sum + group.concurrency, 0), 3)
})

test('never overlaps same database names, including coherent host aliases', () => {
  assert.throws(() => validateDatabases({ api: fixtures.api }))
  const sibling = { ...fixtures.worker }
  for (const [variable] of [...SERVING_LOGINS, ['MIGRATION_DATABASE_URL']]) {
    const url = new URL(sibling[variable])
    url.hostname = '127.0.0.1'
    url.pathname = new URL(fixtures.api.DATABASE_URL).pathname
    sibling[variable] = url.toString()
  }
  assert.throws(() => validateDatabases({ ...fixtures, worker: sibling }), /different protected database names/)
  assert.doesNotThrow(() => validateDatabases(fixtures))
  assert.throws(() => validateDatabases({ ...fixtures, apiUoa: fixtures.api }))
  assert.throws(() => validateDatabases({ ...fixtures, workerUoa: fixtures.apiUoa }))
})

test('finishes all builds before overlapping test groups and isolates worker', async () => {
  let built = false
  let originalProviderVerified = false
  let workerTransactionsVerified = false
  let workerProviderVerified = false
  let releaseWorker
  const barrier = new Promise((resolve) => { releaseWorker = resolve })
  let apiFinished = false
  const started = []
  await runTests({ graph, env, fixtures, run: async (args, childEnv) => {
    if (args[0] === 'build') {
      assert.equal(childEnv.MIGRATION_DATABASE_URL, undefined)
      assert.equal(childEnv.NESSIE_TEST_ADMIN_DATABASE_URL, undefined)
      assert.equal(childEnv.PGPASSWORD, undefined)
      built = true; return
    }
    assert.equal(built, true)
    if (args[0] === 'test:browser-teardown-provider-isolation') {
      assert.equal(started.length, 0)
      for (const key of FIXTURE_KEYS) assert.equal(childEnv[key], fixtures.api[key])
      assert.equal(childEnv.NESSIE_TEST_ADMIN_DATABASE_URL, undefined)
      assert.equal(childEnv.PGPASSWORD, undefined)
      originalProviderVerified = true
      return
    }
    assert.equal(originalProviderVerified, true)
    if (args[0] === 'test:run-transactions-native') {
      assert.equal(started.length, 0)
      assert.ok(args.includes('--only'))
    assert.equal(childEnv.NESSIE_TEST_UOA_FIXTURE_FILE,
      args.includes('--filter=@nessie/worker') ? env.NESSIE_WORKER_TEST_UOA_FIXTURE_FILE : env.NESSIE_TEST_UOA_FIXTURE_FILE)
      for (const key of FIXTURE_KEYS) assert.equal(childEnv[key], fixtures.worker[key])
      assert.equal(childEnv.NESSIE_TEST_ADMIN_DATABASE_URL, undefined)
      assert.equal(childEnv.PGPASSWORD, undefined)
      workerTransactionsVerified = true
      return
    }
    assert.equal(workerTransactionsVerified, true)
    if (args[0] === 'test:deepcrm-isolation') {
      assert.equal(started.length, 0)
      for (const key of FIXTURE_KEYS) assert.equal(childEnv[key], fixtures.worker[key])
      assert.equal(childEnv.NESSIE_TEST_ADMIN_DATABASE_URL, undefined)
      assert.equal(childEnv.PGPASSWORD, undefined)
      workerProviderVerified = true
      return
    }
    assert.equal(workerProviderVerified, true)
    assert.ok(args.includes('--only'))

    const worker = args.includes('--filter=@nessie/worker')
    for (const key of FIXTURE_KEYS) assert.equal(childEnv[key], (worker ? fixtures.worker : fixtures.api)[key])
    assert.equal(childEnv.NESSIE_TEST_ADMIN_DATABASE_URL, undefined)
    assert.equal(childEnv.PGPASSWORD, undefined)
    started.push(args)
    if (worker) await barrier
    else if (args.includes('--filter=@nessie/api')) {
      assert.equal(started.length, 2, 'worker and API overlap')
      apiFinished = true
      releaseWorker()
    } else assert.equal(apiFinished, true, 'other cannot change API fixture mode before API finishes')
  } })
  assert.equal(started.length, 3)
})

test('build failure starts no tests; group failure still waits for the other suites', async () => {
  const calls = []
  await assert.rejects(runTests({ graph, env, fixtures, run: async (args) => {
    calls.push(args[0]); throw new Error('compile error')
  } }))
  assert.deepEqual(calls, ['build'])
  let completed = 0
  await assert.rejects(runTests({ graph, env, fixtures, run: async (args) => {
    if (['build', 'test:browser-teardown-provider-isolation', 'test:run-transactions-native',
      'test:deepcrm-isolation'].includes(args[0])) return
    if (args.includes('--filter=@nessie/api')) throw new Error('assertion failed')
    await new Promise((resolve) => setImmediate(resolve))
    completed++
  } }))
  assert.equal(completed, 2)
})

test('mixed database, wrong role and partial fixture env refuse before any build or test', async () => {
  const changed = new URL(fixtures.api.POLICY_CONTROL_DATABASE_URL)
  changed.pathname = new URL(fixtures.worker.DATABASE_URL).pathname
  for (const fixture of [{ ...fixtures.api, POLICY_CONTROL_DATABASE_URL: changed.toString() },
    { ...fixtures.api, DISPATCH_CONTROL_DATABASE_URL: fixtures.api.AUTH_CONTROL_DATABASE_URL },
    { ...fixtures.api, DESCRIPTOR_CONTROL_DATABASE_URL: undefined }]) {
    const calls = []
    await assert.rejects(runTests({ graph, env, fixtures: { ...fixtures, api: fixture },
      run: async () => calls.push('ran') }), /configuration refused/)
    await assert.rejects(runLeg({ env, fixture, uoaFixture: fixtures.apiUoa, graph, leg: 'api', packages: ['@nessie/api'],
      run: async () => calls.push('built'), runScript: async () => calls.push('tested'), scripts: () => ({}) }),
    /configuration refused/)
    assert.deepEqual(calls, [])
  }
})

test('every group reports its terminal result after all groups finish', async () => {
  const reported = [], completed = []
  await assert.rejects(runTests({ graph, env, fixtures, report: (line) => {
    assert.equal(completed.length, 3)
    reported.push(line)
  }, run: async (args) => {
    if (['build', 'test:browser-teardown-provider-isolation', 'test:run-transactions-native',
      'test:deepcrm-isolation'].includes(args[0])) return
    const group = args.includes('--filter=@nessie/api') ? 'api' : args.includes('--filter=@nessie/worker') ? 'worker' : 'other'
    await new Promise((done) => setImmediate(done))
    completed.push(group)
    if (group === 'api') throw new Error('private-provider-detail-sentinel')
  } }), { message: 'Test groups failed: api' })
  assert.deepEqual(reported, ['Test group worker: passed', 'Test group api: failed', 'Test group other: passed'])
})

test('each leg draws its packages from its planned group; an out-of-scope leg has none', () => {
  const plan = testPlan(graph)
  assert.deepEqual(legPackages(plan, 'api'), ['@nessie/api'])
  assert.deepEqual(legPackages(plan, 'worker-unit'), ['@nessie/worker'])
  assert.deepEqual(legPackages(plan, 'worker-db'), ['@nessie/worker'])
  assert.deepEqual(legPackages(plan, 'other'), ['@nessie/runtime'])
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
    fixture: fixtures.api, uoaFixture: fixtures.apiUoa,
    graph: legGraph,
    leg: 'api',
    packages: ['@nessie/api'],
    run: async (args, childEnv) => {
      if (args[0] === 'build') assert.equal(childEnv.MIGRATION_DATABASE_URL, undefined)
      else for (const key of FIXTURE_KEYS) assert.equal(childEnv[key], fixtures.api[key])
      calls.push(['turbo', ...args])
    },
    runScript: async (directory, script, childEnv) => {
      for (const key of FIXTURE_KEYS) assert.equal(childEnv[key], fixtures.api[key])
      assert.equal(childEnv.NESSIE_TEST_ADMIN_DATABASE_URL, undefined)
      calls.push(['script', directory, script])
    },
    scripts: () => ({ test: 'node --test --import tsx "test/**/*.test.ts"' }),
    shard: '1/3',
  })
  assert.equal(ran, true)
  assert.deepEqual(calls, [
    ['turbo', 'build', '--concurrency=4', '--filter=@nessie/runtime'],
    ['turbo', 'test:browser-teardown-provider-isolation', '--concurrency=1', '--filter=@nessie/api', '--only'],
    ['script', 'api', 'node --test --test-reporter=tap --test-shard=1/3 --import tsx "test/**/*.test.ts"'],
  ])
})

test('the other leg tests its packages through Turbo and cannot be sharded', async () => {
  const calls = []
  const unexpected = async () => { throw new Error('unexpected') }
  await runLeg({
    env, fixture: fixtures.api, uoaFixture: fixtures.apiUoa, graph: { tasks: [] }, leg: 'other', packages: ['@nessie/runtime'],
    run: async (args) => { calls.push(args) }, runScript: unexpected, scripts: () => ({}),
  })
  assert.deepEqual(calls, [['test', '--only', '--continue', '--concurrency=1', '--filter=@nessie/runtime']])
  await assert.rejects(runLeg({
    env, fixture: fixtures.api, uoaFixture: fixtures.apiUoa, graph: { tasks: [] }, leg: 'other', packages: ['@nessie/runtime'], shard: '1/2',
    run: async () => {}, runScript: unexpected, scripts: () => ({}),
  }), /cannot be sharded/)
})

test('original browser provider failure prevents every ordinary suite', async () => {
  const calls = []
  await assert.rejects(runTests({ graph, env, fixtures, run: async (args) => {
    calls.push(args[0])
    if (args[0] === 'test:browser-teardown-provider-isolation') throw new Error('Original provider source refused')
  } }), /Original provider source refused/)
  assert.deepEqual(calls, ['build', 'test:browser-teardown-provider-isolation'])
  const legCalls = []
  await assert.rejects(runLeg({ env, fixture: fixtures.api, uoaFixture: fixtures.apiUoa, graph: { tasks: [] }, leg: 'api', shard: '1/3',
    packages: ['@nessie/api'], scripts: () => ({ test: 'node --test test/**/*.test.ts' }),
    run: async (args) => { legCalls.push(args[0]); throw new Error('Original provider source refused') },
    runScript: async () => { legCalls.push('ordinary') },
  }), /Original provider source refused/)
  assert.deepEqual(legCalls, ['test:browser-teardown-provider-isolation'])
})

test('later API shards do not repeat the original browser queue sweep', async () => {
  const calls = []
  await runLeg({ env, fixture: fixtures.api, uoaFixture: fixtures.apiUoa, graph: { tasks: [
    { package: '@nessie/api', task: 'test', command: 'node --test', directory: 'api' },
  ] }, leg: 'api', shard: '2/3', packages: ['@nessie/api'],
  scripts: () => ({ test: 'node --test test/**/*.test.ts' }),
  run: async () => { calls.push('unexpected queue sweep') }, runScript: async () => { calls.push('ordinary') },
  })
  assert.deepEqual(calls, ['ordinary'])
})

test('complete worker provider failure prevents every ordinary suite', async () => {
  const calls = []
  await assert.rejects(runTests({ graph, env, fixtures, run: async (args) => {
    calls.push(args[0])
    if (args[0] === 'test:deepcrm-isolation') throw new Error('Original worker provider source refused')
  } }), /Original worker provider source refused/)
  assert.deepEqual(calls, ['build', 'test:browser-teardown-provider-isolation',
    'test:run-transactions-native', 'test:deepcrm-isolation'])
  const legCalls = []
  await assert.rejects(runLeg({ env, fixture: fixtures.worker, uoaFixture: fixtures.workerUoa, graph: { tasks: [] },
    leg: 'worker-db', shard: '1/2', packages: ['@nessie/worker'], scripts: () => ({}),
    run: async (args, childEnv) => {
      for (const key of FIXTURE_KEYS) assert.equal(childEnv[key], fixtures.worker[key])
      assert.equal(childEnv.NESSIE_TEST_ADMIN_DATABASE_URL, undefined)
      assert.equal(childEnv.PGPASSWORD, undefined)
      legCalls.push(args[0])
      if (args[0] === 'test:deepcrm-isolation') throw new Error('Original worker provider source refused')
    }, runScript: async () => { legCalls.push('ordinary') },
  }), /Original worker provider source refused/)
  assert.deepEqual(legCalls, ['test:run-transactions-native', 'test:deepcrm-isolation'])
})

test('the first worker database leg finishes the complete cohort before ordinary writers', async () => {
  for (const shard of [undefined, '1/2']) {
    const calls = []
    await runLeg({ env, fixture: fixtures.worker, uoaFixture: fixtures.workerUoa, graph: { tasks: [
      { package: '@nessie/worker', task: 'test', command: 'node --test', directory: 'worker' },
      { package: '@nessie/runtime', task: 'build', command: 'tsc' },
    ] }, leg: 'worker-db', shard, packages: ['@nessie/worker'],
    scripts: () => ({ 'test:db': 'node --test test/db/*.test.ts' }),
    run: async (args, childEnv) => {
      if (args[0] === 'build') assert.equal(childEnv.MIGRATION_DATABASE_URL, undefined)
      else if (args[0] === 'test:run-transactions-native') {
        assert.ok(args.includes('--only'))

        for (const key of FIXTURE_KEYS) assert.equal(childEnv[key], fixtures.worker[key])
        assert.equal(childEnv.NESSIE_TEST_ADMIN_DATABASE_URL, undefined)
        assert.equal(childEnv.PGPASSWORD, undefined)
      } else {
        assert.equal(args[0], 'test:deepcrm-isolation')
        for (const key of FIXTURE_KEYS) assert.equal(childEnv[key], fixtures.worker[key])
        assert.equal(childEnv.NESSIE_TEST_ADMIN_DATABASE_URL, undefined)
        assert.equal(childEnv.PGPASSWORD, undefined)
      }
      calls.push(args[0])
    }, runScript: async () => { calls.push('ordinary') },
    })
    assert.deepEqual(calls, ['build', 'test:run-transactions-native', 'test:deepcrm-isolation', 'ordinary'])
  }
})

test('the first worker database leg stops when its required native transactions fail', async () => {
  const calls = []
  await assert.rejects(runLeg({ env, fixture: fixtures.worker, uoaFixture: fixtures.workerUoa, graph: { tasks: [] }, leg: 'worker-db',
    shard: '1/2', packages: ['@nessie/worker'], scripts: () => ({}), run: async (args) => {
      calls.push(args[0])
      throw new Error('native transaction refusal')
    }, runScript: async () => { calls.push('ordinary') },
  }), /native transaction refusal/)
  assert.deepEqual(calls, ['test:run-transactions-native'])
})

test('later worker database and unit legs do not repeat the complete provider cohort', async () => {
  for (const [leg, shard] of [['worker-db', '2/2'], ['worker-unit', undefined]]) {
    const calls = []
    await runLeg({ env, fixture: fixtures.worker, uoaFixture: fixtures.workerUoa, graph: { tasks: [
      { package: '@nessie/worker', task: 'test', command: 'node --test', directory: 'worker' },
    ] }, leg, shard, packages: ['@nessie/worker'],
    scripts: () => ({ 'test:db': 'node --test test/db/*.test.ts', 'test:unit': 'node --test test/*.test.ts' }),
    run: async () => { calls.push('unexpected provider cohort') },
    runScript: async () => { calls.push('ordinary') },
    })
    assert.deepEqual(calls, ['ordinary'])
  }
})

test('a leg with nothing in scope builds and runs nothing', async () => {
  const unexpected = async () => { throw new Error('unexpected') }
  const ran = await runLeg({
    env, fixture: fixtures.api, uoaFixture: fixtures.apiUoa, graph: { tasks: [] }, leg: 'worker-db', packages: [], shard: '1/2',
    run: unexpected, runScript: unexpected, scripts: () => ({}),
  })
  assert.equal(ran, false)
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

test('CI administrator credentials exist only in offline provisioning steps; production children use protected wrappers', async () => {
  const ci = parse(await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'))
  for (const jobName of ['test-legs', 'upgrade-path', 'smoke', 'multi-instance-smoke']) {
    const job = ci.jobs[jobName]
    assert.equal(job.env?.DATABASE_URL, undefined)
    assert.equal(job.env?.MIGRATION_DATABASE_URL, undefined)
    assert.equal(job.services.postgres.env.POSTGRES_DB, 'postgres')
    const provision = job.steps.find((step) => step.name === 'Provision protected test fixture')
    assert.match(provision.run, /provision-protected-test-fixture\.mjs --ci-service --group=/)
    assert.ok(provision.env.NESSIE_TEST_ADMIN_DATABASE_URL)
    for (const step of job.steps) {
      if (step.env?.NESSIE_TEST_ADMIN_DATABASE_URL) {
        if (step.name === 'Verify five pristine bootstrap profiles') {
          assert.equal(jobName, 'test-legs')
          assert.equal(step.run, 'node scripts/ci-pristine-bootstrap.mjs --ci-service')
          assert.match(step.if, /matrix\.group == 'api' && matrix\.shard == '1\/3'/)
        } else assert.match(step.run, /provision-protected-test-fixture/)
      }
      assert.equal(step.env?.DATABASE_URL, undefined)
      assert.doesNotMatch(step.run ?? '', /prisma:migrate:deploy|upgrade-smoke\.mjs/)
    }
    assert.ok(job.steps.some((step) => step.run === 'node --test scripts/protected-test-fixture.actual-postgres.test.mjs'))
  }
  const multi = ci.jobs['multi-instance-smoke']
  const chaos = multi.steps.find((step) => step.id === 'chaos')
  assert.equal(chaos['continue-on-error'], true)
  assert.equal(chaos.env.NESSIE_TEST_FIXTURE_FILE, '${{ env.NESSIE_CHAOS_TEST_FIXTURE_FILE }}')
  for (const jobName of ['smoke', 'multi-instance-smoke']) {
    for (const step of ci.jobs[jobName].steps.filter((entry) => entry.run?.includes('test:smoke'))) {
      assert.match(step.run, /^node scripts\/with-protected-test-fixture\.mjs -- /)
    }
  }
})
