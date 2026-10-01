import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { Client } from 'pg'
import { withAdmittedTeamScope } from '../src/index.js'
import { createBrowserTeardownFixture } from './helpers/browser-teardown-fixture.js'
import { createMaintenanceFixture, type MaintenanceFixture } from './helpers/maintenance-fixture.js'

const observeLock = async (f: MaintenanceFixture, pid: number, query: string) => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const rows = await f.fixture.$queryRawUnsafe<Array<{ waiting: boolean }>>(`SELECT EXISTS(
      SELECT 1 FROM pg_stat_activity a WHERE a.datname=current_database()
       AND $1::integer=ANY(pg_blocking_pids(a.pid)) AND a.query LIKE $2) AS waiting`, pid, query)
    if (rows[0]?.waiting) return
    await setTimeout(50)
  }
  assert.fail('The original operation must reach and wait on its exact native source lock.')
}

test('browser teardown retains its original human and private native audience', async (t) => {
  for (const reason of ['session', 'generation', 'subject', 'uoa', 'issuer', 'binding', 'parent', 'receipt', 'boot']) {
    await t.test(`retired original ${reason} refuses an already reduced continuation`, async () => {
      const f = await createMaintenanceFixture()
      try {
        const browser = await createBrowserTeardownFixture(f), source = await browser.create()
        const prepared = await browser.prepare(source)
        await browser.authorize(prepared)
        await f.broker.reduceOriginalBrowserTeardown(await prepared.cap(), prepared.input)
        switch (reason) {
        case 'session':
          await f.fixture.authSession.update({ where: { id: f.sessions[0]!.id }, data: { revokedAt: new Date() } })
          break
        case 'generation':
          await f.fixture.authSession.update({ where: { id: f.sessions[0]!.id },
            data: { scopeGeneration: 1n, selectedTeamId: f.teams[1]!.id } })
          break
        case 'subject':
          await f.fixture.user.update({ where: { id: f.humans[0]!.id }, data: { tokenVersion: 1 } })
          break
        case 'uoa':
          await f.fixture.$executeRawUnsafe(`UPDATE security.session_authority_bindings
            SET external_org_id='replaced-uoa-org',external_team_id='replaced-uoa-team',
              uoa_subject='replaced-uoa-subject',uoa_token_version=1
            WHERE session_id=$1::uuid AND scope_generation=0`, f.sessions[0]!.id)
          break
        case 'issuer':
          await f.fixture.$executeRawUnsafe(`UPDATE security.source_authority_grants SET revoked_at=clock_timestamp()
            WHERE id=(SELECT source_authority_ref FROM security.browser_grant_origins WHERE grant_id=$1::uuid)`,
          source.grant.id)
          break
        case 'binding':
          await f.fixture.$executeRawUnsafe(`UPDATE security.session_authority_bindings
            SET expires_at=clock_timestamp()-interval '1 second' WHERE session_id=$1::uuid AND scope_generation=0`,
          f.sessions[0]!.id)
          break
        case 'parent':
          await f.scoped(0, () => f.db.agentBinding.deleteMany({ where: {
            agentId: browser.home.agent.id, channelId: browser.home.channel.id,
          } }))
          break
        case 'receipt':
          await prepared.settle()
          break
        case 'boot':
          await f.fixture.$executeRawUnsafe(`UPDATE security.worker_boot_receipts SET revoked_at=clock_timestamp()
            WHERE id=$1::uuid`, prepared.proof.workerBootId)
          break
        }
        await assert.rejects(f.broker.assertOriginalBrowserTeardown(await prepared.cap(), prepared.input))
        await assert.rejects(browser.authorize(prepared))
        await assert.rejects(f.broker.completeOriginalBrowserTeardown(await prepared.cap(), {
          ...prepared.input, outcome: 'stopped',
        }))
        const current = await f.fixture.cloudBrowserSession.findUniqueOrThrow({ where: { id: source.session.id } })
        assert.equal(current.status, 'releasing'); assert.equal(current.endedAt, null)
        if (!['receipt', 'boot'].includes(reason)) await prepared.settle()
      } finally { await f.close() }
    })
  }
  await t.test('unproved historical grants and a successor run never become teardown sources', async () => {
    const f = await createMaintenanceFixture()
    try {
      const browser = await createBrowserTeardownFixture(f), execution = await browser.execute()
      const legacy = await f.fixture.browserPersonalAccessGrant.create({ data: { organizationId: f.org.id,
        teamId: f.teams[0]!.id, isolationState: 'active', runId: execution.run.id, threadId: execution.thread.id,
        agentId: browser.home.agent.id, userId: f.humans[0]!.id, origins: ['https://original.invalid'],
        expiresAt: new Date(Date.now()+3_000) } })
      const source = await browser.activate(execution, legacy, execution.run.id)
      await browser.waitDue(source)
      const legacyClaim = await f.claim('api_agent_card_expiry', source.card.id)
      await assert.rejects(f.broker.prepareOriginalBrowserTeardown(await legacyClaim.cap(), legacyClaim.proof))
      await legacyClaim.settle()
      const originalCount = await f.fixture.$queryRawUnsafe<Array<{ count: bigint }>>(`
        SELECT count(*) FROM security.browser_grant_origins WHERE grant_id=$1::uuid`, legacy.id)
      assert.equal(originalCount[0]?.count, 0n)
      assert.equal((await f.fixture.agentCard.findUniqueOrThrow({ where: { id: source.card.id } })).status, 'open')
      const original = await browser.create(), prepared = await browser.prepare(original)
      const successor = await f.scoped(0, () => f.db.run.create({ data: { agentId: browser.home.agent.id,
        threadId: original.thread.id, principalUserId: f.humans[0]!.id } }))
      await assert.rejects(f.scoped(0, () => f.db.cloudBrowserSession.update({ where: { id: original.session.id },
        data: { runId: successor.id } })))
      await browser.authorize(prepared)
      await assert.rejects(f.broker.reduceOriginalBrowserTeardown(await prepared.cap(), {
        ...prepared.input, runId: successor.id,
      }))
      assert.equal((await f.fixture.cloudBrowserSession.findUniqueOrThrow({
        where: { id: original.session.id },
      })).runId, null)
      assert.equal((await f.fixture.agentCard.findUniqueOrThrow({ where: { id: original.card.id } })).status, 'open')
      await prepared.settle()
    } finally { await f.close() }
  })
})

test('browser native locks observe the current database clock before effects and capture', async (t) => {
  for (const phase of ['reduce', 'complete']) {
    await t.test(`natural original lease expiry during a native connection lock rolls back ${phase}`, async () => {
      const f = await createMaintenanceFixture()
      const lock = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
      let pending: Promise<void> | undefined
      try {
        const browser = await createBrowserTeardownFixture(f), source = await browser.create()
        const prepared = await browser.prepare(source, 4)
        await browser.authorize(prepared)
        if (phase === 'complete') await f.broker.reduceOriginalBrowserTeardown(await prepared.cap(), prepared.input)
        const before = await f.fixture.cloudBrowserSession.findUniqueOrThrow({ where: { id: source.session.id } })
        const card = await f.fixture.agentCard.findUniqueOrThrow({ where: { id: source.card.id } })
        await lock.connect(); await lock.query('BEGIN')
        const pid = Number((await lock.query('SELECT pg_backend_pid() AS id')).rows[0].id)
        await lock.query('SELECT id FROM public.cloud_browser_connections WHERE id=$1::uuid FOR UPDATE',
          [source.connection.id])
        const cap = await prepared.cap()
        const operation = phase === 'reduce'
          ? f.broker.reduceOriginalBrowserTeardown(cap, prepared.input)
          : f.broker.completeOriginalBrowserTeardown(cap, { ...prepared.input, outcome: 'stopped' })
        pending = assert.rejects(operation, { code: '42501' })
        await observeLock(f, pid, `SELECT security.dispatch_${phase}_original_browser_teardown%`)
        for (;;) {
          const state = await f.fixture.$queryRawUnsafe<Array<{ expired: boolean }>>(`
            SELECT lease_expires_at<=clock_timestamp() AS expired FROM security.sweep_claim_receipts
             WHERE id=$1::uuid`, prepared.proof.receiptId)
          if (state[0]?.expired) break
          await setTimeout(50)
        }
        await lock.query('COMMIT'); await pending
        assert.deepEqual(await f.fixture.cloudBrowserSession.findUniqueOrThrow({
          where: { id: source.session.id },
        }), before)
        assert.deepEqual(await f.fixture.agentCard.findUniqueOrThrow({ where: { id: source.card.id } }), card)
        await prepared.settle()
      } finally { await lock.query('ROLLBACK').catch(() => undefined); await lock.end();
        await pending?.catch(() => undefined); await f.close() }
    })
  }
  await t.test('the actual claimed grant insert waits on its original SID and rolls back after lease expiry', async () => {
    const f = await createMaintenanceFixture()
    const lock = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
    let pending: Promise<void> | undefined
    try {
      const browser = await createBrowserTeardownFixture(f), source = await browser.execute(4)
      const original = await source.job.scope(), grantId = randomUUID()
      await lock.connect(); await lock.query('BEGIN')
      const pid = Number((await lock.query('SELECT pg_backend_pid() AS id')).rows[0].id)
      await lock.query('SELECT id FROM public.auth_sessions WHERE id=$1::uuid FOR UPDATE', [f.sessions[0]!.id])
      pending = assert.rejects(withAdmittedTeamScope(original, async () => f.db.browserPersonalAccessGrant.create({
        data: { id: grantId, organizationId: f.org.id, userId: f.humans[0]!.id, agentId: browser.home.agent.id,
          runId: source.run.id, threadId: source.thread.id, origins: ['https://original.invalid'],
          expiresAt: new Date(Date.now()+90_000) },
      })))
      await observeLock(f, pid, '%browser_personal_access_grants%')
      for (;;) {
        const state = await f.fixture.$queryRawUnsafe<Array<{ expired: boolean }>>(`
          SELECT lease_expires_at<=clock_timestamp() AS expired FROM security.job_claim_receipts
           WHERE id=$1::uuid`, source.job.proof.receiptId)
        if (state[0]?.expired && Date.now()>=original.expiresAt) break
        await setTimeout(50)
      }
      await lock.query('COMMIT'); await pending
      assert.equal(await f.fixture.browserPersonalAccessGrant.findUnique({ where: { id: grantId } }), null)
      const rows = await f.fixture.$queryRawUnsafe<Array<{ count: bigint }>>(`
        SELECT count(*) FROM security.browser_grant_origins WHERE grant_id=$1::uuid`, grantId)
      assert.equal(rows[0]?.count, 0n)
      await f.fixture.authSession.update({ where: { id: f.sessions[0]!.id }, data: { revokedAt: new Date() } })
    } finally { await lock.query('ROLLBACK').catch(() => undefined); await lock.end();
      await pending?.catch(() => undefined); await f.close() }
  })
})
