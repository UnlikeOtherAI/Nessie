import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import { disconnectControlPools, TeamScopeError } from '@nessie/db'
import { createLocalBootstrapControl, createWorkerDispatchRuntime, createWorkerTeamAuthorityRuntime,
  type WorkerDispatchRuntime } from '@nessie/runtime'
import { Client } from 'pg'

import { createServerContext } from '../../src/lib/server-context.js'
import { startApiProcessControl } from '../../src/services/api-process-control.js'
import { requireIsolatedAuthFixture } from '../isolation-auth-fixture.js'

/** This profile begins with explicit no-IdP mode, without any prepared seal. */
test('fixed original installation state uses offline mode and current process lifetime', async (t) => {
  const offline = new Client(requireIsolatedAuthFixture().migrationUrl)
  const locker = new Client(requireIsolatedAuthFixture().migrationUrl)
  await Promise.all([offline.connect(), locker.connect()])
  const keys = ['NESSIE_MODE', 'NESSIE_CONFIG_PATH', 'NESSIE_AUTH_SECRET', 'DEEPSIGNAL_MCP_APP_KEY', 'UOA_DOMAIN',
    'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET', 'NESSIE_AUTH_PROVIDERS']
  const saved = new Map(keys.map((key) => [key, process.env[key]]))
  for (const key of keys) delete process.env[key]
  process.env.NESSIE_MODE = 'local'
  process.env.NESSIE_CONFIG_PATH = '/nonexistent/nessie-pristine-bootstrap-mode.json'
  process.env.NESSIE_AUTH_SECRET = randomUUID()
  const context = createServerContext()
  const runtimes: WorkerDispatchRuntime[] = []
  const start = async () => {
    const instanceId = randomUUID()
    const authority = createWorkerTeamAuthorityRuntime({ settings: null, uoaConfigured: false })
    const runtime = await createWorkerDispatchRuntime({ workerInstanceId: instanceId,
      authorizeClaim: authority.authorizeClaim })
    runtimes.push(runtime)
    const source = await offline.query('SELECT id FROM security.worker_boot_receipts WHERE worker_identity_digest=$1',
      [createHash('sha256').update(instanceId).digest('hex')])
    assert.equal(source.rowCount, 1)
    return { runtime, id: source.rows[0].id as string, control: createLocalBootstrapControl(runtime) }
  }
  const waitForClock = async (expiry: number) => {
    for (let n = 0; n < 150; n++) {
      const clock = await offline.query('SELECT extract(epoch FROM clock_timestamp())*1000 AS now_ms')
      if (Number(clock.rows[0].now_ms) > expiry + 100) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail('The captured source must expire on the native database clock.')
  }
  try {
    await t.test('unprepared local startup refuses without user-count or historical ownership inference', async () => {
      await assert.rejects(startApiProcessControl(context), /offline preparation/)
      assert.equal((await offline.query('SELECT 1 FROM security.local_installation_readiness')).rowCount, 0)
      assert.equal((await offline.query('SELECT 1 FROM public.users')).rowCount, 0)
      assert.equal((await offline.query('SELECT 1 FROM security.control_tick_claims')).rowCount, 0)
    })
    const original = await start()
    await t.test('deployment flags cannot turn an incomplete local installation into configured IdP mode', async () => {
      process.env.NESSIE_MODE = 'hosted'
      try {
        assert.equal(await original.control.isOperationalReady(), false)
        assert.equal(await original.control.resolveState(), null)
      } finally { process.env.NESSIE_MODE = 'local' }
    })
    await t.test('the actual offline IdP installation permits only the current genuine BOOT projection', async () => {
      await offline.query('SELECT security.install_authentication_mode(false)')
      assert.equal(await original.control.isOperationalReady(), true)
      assert.throws(() => createLocalBootstrapControl({ ...original.runtime }))
      assert.throws(() => createLocalBootstrapControl(Object.create(original.runtime)))
      assert.equal((await offline.query('SELECT 1 FROM public.users')).rowCount, 0)
    })
    await t.test('original source retirement behind an observed BOOT lock refuses the projection', async () => {
      await locker.query('BEGIN')
      try {
        await locker.query('SELECT id FROM security.worker_boot_receipts WHERE id=$1 FOR UPDATE', [original.id])
        const read = original.control.isOperationalReady().then(() => ({ accepted: true, code: undefined }),
          (error: { code?: string }) => ({ accepted: false, code: error.code }))
        let observed = false
        for (let n = 0; n < 100; n++) {
          const locks = await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity a
            WHERE a.datname=current_database() AND a.wait_event_type='Lock'
            AND a.query LIKE '%security.auth_begin_purpose_capability(%') AS blocked`)
          if (locks.rows[0].blocked) { observed = true; break }
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
        assert.equal(observed, true)
        await locker.query('UPDATE security.worker_boot_receipts SET revoked_at=clock_timestamp() WHERE id=$1', [original.id])
        await locker.query('COMMIT')
        assert.deepEqual(await read, { accepted: false, code: '42501' })
        await assert.rejects(original.control.isOperationalReady(), { code: '42501' })
      } finally { await locker.query('ROLLBACK').catch(() => {}) }
    })
    await t.test('the fixed projection cannot commit after its actual original BOOT expires', async () => {
      const live = await start()
      const expiry = await offline.query(`UPDATE security.worker_boot_receipts
        SET expires_at=clock_timestamp()+interval '1800 milliseconds' WHERE id=$1
        RETURNING extract(epoch FROM expires_at)*1000 AS expiry`, [live.id])
      const deadline = Number(expiry.rows[0].expiry)
      const query = Client.prototype.query
      let observed = false
      const held = t.mock.method(Client.prototype, 'query', function (this: Client, ...args: unknown[]) {
        const user = (this as Client & { connectionParameters?: { user?: string } }).connectionParameters?.user
        if (args[0] === 'COMMIT' && user === `${process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX}_auth`) {
          observed = true
          return waitForClock(deadline).then(() => query.apply(this, args as Parameters<typeof query>))
        }
        return query.apply(this, args as Parameters<typeof query>)
      })
      try { await assert.rejects(live.control.isOperationalReady(), { code: '42501' }) }
      finally { held.mock.restore() }
      assert.equal(observed, true)
      await assert.rejects(live.control.isOperationalReady(), { code: '42501' })
    })
  } finally {
    for (const runtime of runtimes) await runtime.close().catch((error: { code?: string }) => {
      assert.ok(error instanceof TeamScopeError || error.code === '42501', 'Only original-source retirement may refuse drain.')
    })
    await Promise.all([offline.end(), locker.end(), disconnectControlPools()])
    await context.disconnectPrismaClient()
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
