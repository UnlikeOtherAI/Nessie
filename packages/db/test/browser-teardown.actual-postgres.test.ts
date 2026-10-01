import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { Client } from 'pg'
import { createAuthControlAdmitter, readOriginalBrowserTeardownTarget } from '../src/index.js'
import { createBrowserTeardownFixture } from './helpers/browser-teardown-fixture.js'
import { createMaintenanceFixture } from './helpers/maintenance-fixture.js'

test('original browser teardown uses the real delayed private login source', async (t) => {
  const f = await createMaintenanceFixture()
  try {
    const browser = await createBrowserTeardownFixture(f)
    await t.test('all five catalogues stay closed and control roles have no private bytes or origin projection', async () => {
      for (const [key, role] of [['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
        ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'], ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'],
        ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']]) {
        const raw = new Client({ connectionString: process.env[key!] })
        await raw.connect()
        try {
          assert.equal((await raw.query('SELECT security.check_closed_catalogue($1) AS safe', [role])).rows[0].safe, true)
          for (const sql of ['SELECT * FROM security.browser_grant_origins',
            'SELECT * FROM security.browser_teardown_intents']) await assert.rejects(raw.query(sql), { code: '42501' })
          if (role !== 'nessie_runtime') for (const sql of [
            'SELECT ciphertext FROM mcp_oauth_secret', 'SELECT browser_login FROM agent_cards',
          ]) await assert.rejects(raw.query(sql), { code: '42501' })
        } finally { await raw.end() }
      }
    })
    await t.test('a human account or unsupported job cannot manufacture an original grant', async () => {
      const execution = await browser.execute()
      const wrong = { organizationId: f.org.id, agentId: browser.home.agent.id, userId: f.humans[0]!.id,
        runId: execution.run.id, threadId: execution.thread.id, origins: ['https://original.invalid'],
        expiresAt: new Date(Date.now()+90_000) }
      await assert.rejects(f.scoped(0, () => f.db.browserPersonalAccessGrant.create({ data: wrong })))
      await assert.rejects(execution.job.scoped(() => f.db.browserPersonalAccessGrant.create({
        data: { ...wrong, userId: f.humans[1]!.id },
      })))
      await f.fixture.$executeRawUnsafe('UPDATE public.queue_jobs SET payload=$1::jsonb WHERE id=$2::uuid',
        JSON.stringify({ ...execution.payload, unsupportedAuthority: true }), execution.queueId)
      await assert.rejects(browser.capture(execution))
      await f.fixture.$executeRawUnsafe('UPDATE public.queue_jobs SET payload=$1::jsonb WHERE id=$2::uuid',
        JSON.stringify(execution.payload), execution.queueId)
      await execution.job.settle()
    })
    await t.test('expired no-context session retains its original pointer through provider completion', async () => {
      const source = await browser.create()
      assert.equal(source.session.runId, null)
      const prepared = await browser.prepare(source)
      const human = await browser.authorize(prepared)
      assert.equal(human.authorityRef, f.sessions[0]!.id)
      const original = await f.fixture.$queryRawUnsafe<Array<{ sid: string; run_id: string; executor: string }>>(`
        SELECT session_id::text AS sid,run_id::text,executor_digest AS executor FROM security.browser_grant_origins
         WHERE grant_id=$1::uuid`, source.grant.id)
      assert.equal(original[0]?.sid, f.sessions[0]!.id)
      assert.equal(original[0]?.run_id, source.run.id)
      assert.equal(original[0]?.executor, createHash('sha256').update(source.run.executorToken!).digest('hex'))
      for (const person of [1, 2]) {
        await assert.rejects(f.scoped(person, () => readOriginalBrowserTeardownTarget(f.db, prepared.intent)))
        await assert.rejects(f.broker.confirmOriginalBrowserTeardownAdmission(
          await browser.humanControl(person).admit(prepared.intent), prepared.input))
      }
      await assert.rejects(f.broker.reduceOriginalBrowserTeardown(await prepared.cap(), {
        ...prepared.input, sessionId: source.session.id,
      }))
      await assert.rejects(f.broker.reduceOriginalBrowserTeardown(await prepared.cap(), {
        ...prepared.input, intentFence: 'f'.repeat(64),
      }))
      await assert.rejects(f.broker.reduceOriginalBrowserTeardown({ ...await prepared.cap() }, prepared.input))
      const target = await f.scoped(0, () => readOriginalBrowserTeardownTarget(f.db, prepared.intent))
      assert.deepEqual(target, { browserSessionId: source.session.id, connectionId: source.connection.id,
        credentialRef: source.secret.ref, credentialMintId: source.secret.credentialMintId,
        credentialEpoch: source.secret.credentialEpoch, providerSessionId: source.session.browserbaseSessionId,
        providerProjectId: source.connection.projectId })
      assert.deepEqual(await f.broker.reduceOriginalBrowserTeardown(await prepared.cap(), prepared.input),
        { changed: true })
      const reduced = await f.scoped(0, () => f.db.cloudBrowserSession.findUniqueOrThrow({
        where: { id: source.session.id },
      }))
      assert.equal(reduced.status, 'releasing')
      assert.equal(reduced.connectCapabilityCiphertext, null)
      assert.equal(reduced.originGate, null)
      assert.equal(reduced.endedAt, null)
      const unchangedCard = await f.scoped(0, () => f.db.agentCard.findUniqueOrThrow({ where: { id: source.card.id } }))
      assert.deepEqual(unchangedCard.spec, source.card.spec)
      assert.deepEqual(unchangedCard.browserLogin, source.card.browserLogin)
      assert.equal(await f.broker.assertOriginalBrowserTeardown(await prepared.cap(), prepared.input), true)
      await assert.rejects(f.scoped(0, () => readOriginalBrowserTeardownTarget(f.db, prepared.intent)))
      assert.deepEqual(await f.broker.completeOriginalBrowserTeardown(await prepared.cap(), {
        ...prepared.input, outcome: 'deferred',
      }), { changed: false })
      assert.equal((await f.scoped(0, () => f.db.cloudBrowserSession.findUniqueOrThrow({
        where: { id: source.session.id },
      }))).status, 'releasing')
      assert.deepEqual(await f.broker.completeOriginalBrowserTeardown(await prepared.cap(), {
        ...prepared.input, outcome: 'stopped',
      }), { changed: true })
      const complete = await f.scoped(0, () => f.db.cloudBrowserSession.findUniqueOrThrow({
        where: { id: source.session.id },
      }))
      assert.equal(complete.status, 'released')
      assert.ok(complete.endedAt)
      assert.equal(complete.browserbaseSessionId, source.session.browserbaseSessionId)
      await assert.rejects(f.broker.assertOriginalBrowserTeardown(await prepared.cap(), prepared.input))
    })
    await t.test('a new sign-in for the same person never replaces the original SID', async () => {
      const source = await browser.create(), prepared = await browser.prepare(source)
      const replacement = await f.fixture.authSession.create({ data: { id: randomUUID(), userId: f.humans[0]!.id,
        selectedOrganizationId: f.org.id, selectedTeamId: f.teams[0]!.id } })
      const cap = createAuthControlAdmitter({ verify: async () => ({ kind: 'interactive_session',
        issuerId: 'nessie.session.v1', authorityRef: replacement.id, authorityFence: '0',
        organizationId: f.org.id, teamId: f.teams[0]!.id, principalId: f.humans[0]!.id, subjectVersion: '0',
        externalOrganizationId: null, externalTeamId: null, evidenceDigest: 'b'.repeat(64), expiresAt: Date.now()+30_000 }) })
      await assert.rejects(f.broker.confirmOriginalBrowserTeardownAdmission(
        await cap.admit(prepared.intent), prepared.input))
      const current = await f.fixture.cloudBrowserSession.findUniqueOrThrow({ where: { id: source.session.id } })
      assert.equal(current.status, 'active')
      await prepared.settle()
    })
    await t.test('the same original human and receipt renew after real card and admission delays', async () => {
      const source = await browser.create(31_000)
      assert.equal(source.card.expiresAt?.getTime(), source.grant.expiresAt.getTime())
      const prepared = await browser.prepare(source), original = await browser.authorize(prepared)
      await f.broker.reduceOriginalBrowserTeardown(await prepared.cap(), prepared.input)
      const before = await f.fixture.$queryRawUnsafe<Array<{ source: string; fence: string; admission: Date }>>(`
        SELECT source_authority_ref::text AS source,source_authority_fence AS fence,
          admission_expires_at AS admission FROM security.sweep_claim_receipts WHERE id=$1::uuid`,
      prepared.proof.receiptId)
      for (;;) {
        const state = await f.fixture.$queryRawUnsafe<Array<{ expired: boolean }>>(`
          SELECT admission_expires_at<=clock_timestamp() AS expired FROM security.sweep_claim_receipts
           WHERE id=$1::uuid`, prepared.proof.receiptId)
        if (state[0]?.expired && Date.now()>before[0]!.admission.getTime()) break
        await setTimeout(100)
      }
      await assert.rejects(f.broker.assertOriginalBrowserTeardown(await prepared.cap(), prepared.input))
      const renewed = await browser.authorize(prepared)
      for (const key of ['organizationId', 'teamId', 'principalId', 'authorityRef', 'authorityFence',
        'subjectVersion'] as const) assert.equal(renewed[key], original[key])
      const after = await f.fixture.$queryRawUnsafe<Array<{ source: string; fence: string; renewed: boolean }>>(`
        SELECT source_authority_ref::text AS source,source_authority_fence AS fence,
          admission_expires_at>clock_timestamp() AS renewed FROM security.sweep_claim_receipts WHERE id=$1::uuid`,
      prepared.proof.receiptId)
      assert.deepEqual(after, [{ source: before[0]!.source, fence: before[0]!.fence, renewed: true }])
      assert.equal(await f.broker.assertOriginalBrowserTeardown(await prepared.cap(), prepared.input), true)
      assert.deepEqual(await f.broker.completeOriginalBrowserTeardown(await prepared.cap(), {
        ...prepared.input, outcome: 'stopped',
      }), { changed: true })
    })
    await t.test('a held provider continuation cannot adopt refreshed credential bytes', async () => {
      const source = await browser.create(), prepared = await browser.prepare(source)
      await browser.authorize(prepared)
      await f.broker.reduceOriginalBrowserTeardown(await prepared.cap(), prepared.input)
      const changed = await f.scoped(0, () => f.db.mcpOAuthSecret.update({ where: { ref: source.secret.ref },
        data: { ciphertext: 'New encrypted provider bytes' } }))
      assert.notEqual(changed.credentialEpoch, source.secret.credentialEpoch)
      await assert.rejects(f.broker.assertOriginalBrowserTeardown(await prepared.cap(), prepared.input))
      await assert.rejects(f.broker.completeOriginalBrowserTeardown(await prepared.cap(), {
        ...prepared.input, outcome: 'stopped',
      }))
      const current = await f.fixture.cloudBrowserSession.findUniqueOrThrow({ where: { id: source.session.id } })
      assert.equal(current.status, 'releasing'); assert.equal(current.endedAt, null)
      await prepared.settle()
    })
    await t.test('a replaced connection ref or provider handle cannot be hydrated or reduced', async () => {
      for (const replace of ['ref', 'handle']) {
        const source = await browser.create(), prepared = await browser.prepare(source)
        await browser.authorize(prepared)
        await f.scoped(0, async () => {
          if (replace === 'ref') {
            const secret = await f.db.mcpOAuthSecret.create({ data: { ref: `browser_new_${randomUUID()}`,
              ciphertext: 'New encrypted key', iv: 'New iv', authTag: 'New tag' } })
            await f.db.cloudBrowserConnection.update({ where: { id: source.connection.id },
              data: { apiKeyRef: secret.ref } })
          } else await f.db.cloudBrowserSession.update({ where: { id: source.session.id },
            data: { browserbaseSessionId: `another_actual_provider_${randomUUID()}` } })
        })
        await assert.rejects(f.scoped(0, () => readOriginalBrowserTeardownTarget(f.db, prepared.intent)))
        await assert.rejects(f.broker.reduceOriginalBrowserTeardown(await prepared.cap(), prepared.input))
        assert.equal((await f.fixture.agentCard.findUniqueOrThrow({ where: { id: source.card.id } })).status, 'open')
        await prepared.settle()
      }
    })
  } finally { await f.close() }
})
