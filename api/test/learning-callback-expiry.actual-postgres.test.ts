import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { getDispatchControl, TeamScopeError } from '@nessie/db'
import { createWorkerDispatchRuntime, createWorkerMechanicalServices, createWorkerTeamAuthorityRuntime,
  freshTeamAuthority, type WorkerDispatchRuntime } from '@nessie/runtime'
import { Client } from 'pg'

import { rememberCallbackFixture } from './helpers/remember-callback-fixture.js'

const logins = [['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
  ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
  ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']] as const
const runtimeFor = (f: Awaited<ReturnType<typeof rememberCallbackFixture>>) => createWorkerDispatchRuntime({
  workerInstanceId: randomUUID(), authorizeClaim: createWorkerTeamAuthorityRuntime(f.liveDeps).authorizeClaim,
})
const retained = async (f: Awaited<ReturnType<typeof rememberCallbackFixture>>) => {
  const result = await f.offline.query(`SELECT
    (SELECT count(*)::int FROM public.learning_source_grants WHERE id=$1) AS grants,
    (SELECT count(*)::int FROM security.learning_callback_sources WHERE grant_id=$1) AS captures,
    (SELECT count(*)::int FROM public.learning_authority_requests WHERE grant_id=$1) AS replays`, [f.binding.grantId])
  return result.rows[0] as { grants: number; captures: number; replays: number }
}
const waitForExpiry = async (f: Awaited<ReturnType<typeof rememberCallbackFixture>>) => {
  for (let i = 0; i < 120; i++) {
    const row = (await f.offline.query('SELECT expires_at<clock_timestamp() AS expired FROM public.learning_source_grants WHERE id=$1',
      [f.binding.grantId])).rows[0]
    if (row?.expired === true) return
    await delay(50)
  }
  assert.fail('Original callback must expire on the database clock.')
}

test('fixed original expiry preserves live callbacks and erases only the expired three-table graph', async (t) => {
  const f = await rememberCallbackFixture()
  const runtimes: WorkerDispatchRuntime[] = []
  f.start()
  try {
    await f.grant(2_000)
    assert.equal((await f.send(await f.token())).statusCode, 200)
    const before = await retained(f)
    assert.deepEqual(before, { grants: 1, captures: 1, replays: 1 })
    runtimes.push(await runtimeFor(f), await runtimeFor(f))
    const services = runtimes.map(createWorkerMechanicalServices)
    await assert.rejects(services[0]!.pruneOriginalLearningCallback(), TeamScopeError)
    assert.throws(() => createWorkerMechanicalServices({ ...runtimes[0]! }), TeamScopeError)
    let own = 0
    await runtimes[0]!.runTeamSweep('learning_callback_expiry', async (target) => {
      if (target.id === f.binding.grantId) own++
    })
    assert.equal(own, 0, 'A live target cannot enter the expiry sweep.')
    assert.deepEqual(await retained(f), before)
    await t.test('all five restricted logins deny raw graph CRUD and unsigned fixed operations', async () => {
      for (const [variable, role] of logins) {
        const client = new Client(process.env[variable]!)
        await client.connect()
        try {
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS ok', [role])).rows[0].ok, true)
          for (const sql of ['SELECT * FROM security.learning_callback_sources',
            'SELECT * FROM public.learning_authority_requests',
            'DELETE FROM public.learning_source_grants WHERE id=$1',
            'DELETE FROM security.learning_callback_sources WHERE grant_id=$1',
            'SELECT security.dispatch_prune_original_learning_callback($1::jsonb)']) {
            await assert.rejects(client.query(sql, sql.includes('$1')
              ? [sql.includes('jsonb') ? JSON.stringify({ grantId: f.binding.grantId }) : f.binding.grantId] : []),
            { code: '42501' })
          }
        } finally { await client.end() }
      }
    })
    await waitForExpiry(f)
    await Promise.all(runtimes.map((runtime, index) => runtime.runTeamSweep('learning_callback_expiry', async (target) => {
      if (target.id !== f.binding.grantId) return
      own++
      const original = (await freshTeamAuthority()).control
      await assert.rejects(getDispatchControl().pruneOriginalLearningCallback({ ...original }, {}), TeamScopeError)
      await assert.rejects(getDispatchControl().pruneOriginalLearningCallback(original,
        { receiptId: target.receiptId, organizationId: f.ids.org, teamId: f.sibling.id }), { code: '42501' })
      assert.deepEqual(await services[index]!.pruneOriginalLearningCallback(), { changed: true })
    })))
    assert.equal(own, 1, 'Concurrent replicas must not each erase the same original target.')
    assert.deepEqual(await retained(f), { grants: 0, captures: 0, replays: 0 })
    assert.equal((await f.send(await f.token())).statusCode, 403)
    await runtimes[0]!.runTeamSweep('learning_callback_expiry', async (target) => {
      assert.notEqual(target.id, f.binding.grantId)
    })
  } finally {
    await Promise.all(runtimes.map(runtime => runtime.close()))
    await f.cleanup()
  }
})

test('expiry after the fixed effect but before its original COMMIT rolls all deletions back', async (t) => {
  const f = await rememberCallbackFixture()
  let runtime: WorkerDispatchRuntime | undefined
  f.start()
  try {
    await f.grant(2_000)
    assert.equal((await f.send(await f.token())).statusCode, 200)
    await waitForExpiry(f)
    runtime = await runtimeFor(f)
    const services = createWorkerMechanicalServices(runtime)
    const query = Client.prototype.query
    let pending = false, held = false
    const mock = t.mock.method(Client.prototype, 'query', function (this: Client, ...args: unknown[]) {
      const sql = args[0]
      const user = (this as Client & { connectionParameters?: { user?: string } }).connectionParameters?.user
      if (user === `${process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX}_dispatch`
        && typeof sql === 'string' && sql.includes('security.dispatch_prune_original_learning_callback(')) pending = true
      if (sql === 'COMMIT' && pending && user === `${process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX}_dispatch`) {
        pending = false; held = true
        return delay(1_200).then(() => query.apply(this, args as Parameters<typeof query>))
      }
      return query.apply(this, args as Parameters<typeof query>)
    })
    try {
      await runtime.runTeamSweep('learning_callback_expiry', async (target) => {
        if (target.id !== f.binding.grantId) return
        await f.offline.query(`UPDATE security.sweep_claim_receipts SET lease_expires_at=clock_timestamp()+interval '1 second',
          admission_expires_at=clock_timestamp()+interval '1 second' WHERE id=$1`, [target.receiptId])
        await assert.rejects(services.pruneOriginalLearningCallback(), { code: '42501' })
      })
    } finally { mock.mock.restore() }
    assert.equal(held, true, 'The genuine fixed RPC must have reached its original COMMIT.')
    assert.deepEqual(await retained(f), { grants: 1, captures: 1, replays: 1 })
  } finally {
    await runtime?.close()
    await f.cleanup()
  }
})

test('original expiry claim ending during a real target lock wait retains the entire callback graph', async () => {
  const f = await rememberCallbackFixture()
  let runtime: WorkerDispatchRuntime | undefined
  let locked = false
  let pending: Promise<{ changed: boolean }> | undefined
  f.start()
  try {
    await f.grant(2_000)
    assert.equal((await f.send(await f.token())).statusCode, 200)
    await waitForExpiry(f)
    runtime = await runtimeFor(f)
    const services = createWorkerMechanicalServices(runtime)
    const holderPid = Number((await f.offline.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
    await f.offline.query('BEGIN'); locked = true
    await f.offline.query('SELECT id FROM public.learning_source_grants WHERE id=$1 FOR UPDATE', [f.binding.grantId])
    let selected = false
    await runtime.runTeamSweep('learning_callback_expiry', async (target) => {
      if (target.id !== f.binding.grantId) return
      selected = true
      const shortened = await f.fixture.$executeRaw`UPDATE security.sweep_claim_receipts
        SET lease_expires_at=clock_timestamp()+interval '1 second',
          admission_expires_at=clock_timestamp()+interval '1 second' WHERE id=${target.receiptId}::uuid`
      assert.equal(shortened, 1)
      pending = services.pruneOriginalLearningCallback()
      void pending.catch(() => undefined)
      let blocked = false
      for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
        const rows = await f.fixture.$queryRaw<Array<{ blocked: boolean }>>`SELECT EXISTS(
          SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
            AND ${holderPid}::int=ANY(pg_blocking_pids(pid))
            AND query LIKE '%security.dispatch_prune_original_learning_callback%') AS blocked`
        blocked = rows[0]?.blocked === true
        if (!blocked) await delay(10)
      }
      assert.equal(blocked, true, 'The original fixed effect must actually wait on this target row.')
      await delay(1_100)
      await f.offline.query('COMMIT'); locked = false
      await assert.rejects(pending, { code: '42501' })
    })
    assert.equal(selected, true, 'The original expired target must have been claimed.')
    assert.deepEqual(await retained(f), { grants: 1, captures: 1, replays: 1 })
  } finally {
    if (locked) await f.offline.query('ROLLBACK')
    await pending?.catch(() => undefined)
    await runtime?.close()
    await f.cleanup()
  }
})
