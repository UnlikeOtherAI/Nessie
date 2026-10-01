import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { promisify } from 'node:util'

import { disconnectControlPools } from '@nessie/db'
import { Client } from 'pg'

import { hashPassword } from '../../src/auth/password.js'
import { createServerContext } from '../../src/lib/server-context.js'
import { startApiProcessControl, type ApiProcessControl } from '../../src/services/api-process-control.js'
import { requireIsolatedAuthFixture } from '../isolation-auth-fixture.js'

const execute = promisify(execFile)
const scenario = process.env.NESSIE_TEST_BOOTSTRAP_CASE ?? 'sequence'
assert.ok(['sequence', 'origin', 'boot'].includes(scenario), 'An explicit compiled bootstrap integrity case is required.')

/** Each irreversible case requires a fresh exclusively owned lexical fixture. */
test(`original first-install integrity: ${scenario}`, async (t) => {
  const offline = new Client(requireIsolatedAuthFixture().migrationUrl)
  const peer = new Client(process.env.DATABASE_URL!)
  await Promise.all([offline.connect(), peer.connect()])
  const keys = ['NESSIE_MODE', 'NESSIE_CONFIG_PATH', 'NESSIE_AUTH_SECRET', 'DEEPSIGNAL_MCP_APP_KEY', 'UOA_DOMAIN',
    'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET', 'NESSIE_AUTH_PROVIDERS']
  const saved = new Map(keys.map((key) => [key, process.env[key]]))
  for (const key of keys) delete process.env[key]
  process.env.NESSIE_MODE = 'local'
  process.env.NESSIE_CONFIG_PATH = '/nonexistent/nessie-pristine-bootstrap-integrity.json'
  process.env.NESSIE_AUTH_SECRET = randomUUID()
  const context = createServerContext()
  const controls: ApiProcessControl[] = []
  try {
    await execute(process.execPath, ['--import', 'tsx', 'src/db/prepare-local-bootstrap-cli.ts'])
    const original = await startApiProcessControl(context)
    controls.push(original)
    const bootstrap = original.localBootstrapControl!
    const state = await bootstrap.resolveState()
    assert.ok(state)
    const owner = { token: state.token, email: 'first-install-integrity@example.invalid',
      displayName: 'Integrity', passwordHash: await hashPassword('fixture-only-password'), userAgent: '' }
    const empty = async () => {
      for (const table of ['users', 'organizations', 'teams', 'auth_sessions']) {
        assert.equal((await offline.query(`SELECT 1 FROM public.${table}`)).rowCount, 0)
      }
      assert.equal((await offline.query('SELECT 1 FROM security.local_bootstrap_birth_receipts')).rowCount, 0)
      assert.equal((await offline.query('SELECT 1 FROM security.audit_v2_anchors')).rowCount, 0)
    }
    await t.test('rollback does not commit an unsupported origin or rearm its original readiness', async () => {
      await offline.query('BEGIN')
      try {
        await offline.query('UPDATE public.push_registration_generations SET value=1 WHERE id=1')
        const invalidated = await offline.query(`SELECT invalidated_at IS NOT NULL AS refused
          FROM security.local_installation_readiness`)
        assert.equal(invalidated.rows[0].refused, true)
      } finally { await offline.query('ROLLBACK') }
      assert.equal(await bootstrap.readPhase(), 'setup')
      await empty()
    })
    if (scenario === 'sequence') {
      await t.test('an earlier runtime allocation blocks consume then refuses untouched-history adoption', async () => {
        await peer.query('BEGIN')
        try {
          await peer.query("SELECT nextval('public.realtime_events_id_seq')")
          const consume = bootstrap.consume(owner).then(() => ({ accepted: true, code: undefined }),
            (error: { code?: string }) => ({ accepted: false, code: error.code }))
          let observed = false
          for (let n = 0; n < 100; n++) {
            const locks = await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
              WHERE NOT l.granted AND l.relation='public.realtime_events_id_seq'::regclass
              AND a.datname=current_database() AND a.query LIKE '%security.auth_bootstrap_local_install(%') AS blocked`)
            if (locks.rows[0].blocked) { observed = true; break }
            await new Promise((resolve) => setTimeout(resolve, 20))
          }
          assert.equal(observed, true)
          await peer.query('COMMIT')
          assert.deepEqual(await consume, { accepted: false, code: '42501' })
          assert.equal((await offline.query('SELECT security.local_bootstrap_sequences_pristine() AS untouched'))
            .rows[0].untouched, false)
          await empty()
        } finally { await peer.query('ROLLBACK').catch(() => {}) }
      })
    } else if (scenario === 'origin') {
      await t.test('an actual unsupported compiled counter permanently invalidates the sealed inventory', async () => {
        const hit = await original.requestRateLimitCounter({ bucket: 'auth.login.ip',
          keyHash: randomBytes(32).toString('hex') })
        assert.equal(hit.count, 1)
        assert.equal(await bootstrap.readPhase(), 'invalidated')
        assert.equal(await bootstrap.resolveState(), null)
        await assert.rejects(bootstrap.consume(owner), { code: '42501' })
        await assert.rejects(offline.query('DELETE FROM security.local_installation_readiness'), { code: '42501' })
        await assert.rejects(offline.query('UPDATE security.local_installation_readiness SET invalidated_at=NULL'),
          { code: '42501' })
        await assert.rejects(execute(process.execPath, ['--import', 'tsx', 'src/db/prepare-local-bootstrap-cli.ts']))
        assert.equal(await bootstrap.readPhase(), 'invalidated')
        await empty()
      })
      await t.test('permanent refusal retires setup locks for unrelated authentic source writers', async () => {
        await peer.query('BEGIN')
        let completed = false
        const counted = peer.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0))")
          .then(() => original.requestRateLimitCounter({ bucket: 'auth.login.ip',
            keyHash: randomBytes(32).toString('hex') }))
          .then((result) => { completed = true; return result }, (error: unknown) => {
            completed = true
            throw error
          })
        try {
          for (let n = 0; n < 100 && !completed; n++) await new Promise((resolve) => setTimeout(resolve, 20))
          assert.equal(completed, true, 'An invalidated seal must not retain its setup writer lock.')
          assert.equal((await counted).count, 1)
        } finally { await peer.query('ROLLBACK') }
        assert.equal(await bootstrap.readPhase(), 'invalidated')
        await empty()
      })
    } else {
      await t.test('a genuine receiver cannot adopt the retired original issuing BOOT', async () => {
        const receiver = await startApiProcessControl(context)
        controls.push(receiver)
        assert.equal(await receiver.localBootstrapControl!.readPhase(), 'setup')
        await original.close()
        await assert.rejects(receiver.localBootstrapControl!.consume(owner), { code: '42501' })
        assert.equal(await receiver.localBootstrapControl!.resolveState(), null)
        await assert.rejects(bootstrap.resolveState())
        await empty()
      })
    }
  } finally {
    for (const control of controls) await control.close()
    await Promise.all([offline.end(), peer.end(), disconnectControlPools()])
    await context.disconnectPrismaClient()
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
