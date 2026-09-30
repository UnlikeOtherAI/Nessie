import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import { createMaintenanceFixture, preparePrivateMaintenanceHome } from './helpers/maintenance-fixture.js'

const past = (age = 10_000) => new Date(Date.now() - age)

test('fixed API expiry commands reduce original metadata without exposing private content', async (t) => {
  const f = await createMaintenanceFixture()
  try {
    const home = await preparePrivateMaintenanceHome(f, 0)
    await t.test('private approval expiry preserves context and cancels only its original parked run', async () => {
      const rows = await f.scoped(0, async () => {
        await f.db.run.update({ where: { id: home.run.id }, data: { status: 'waiting_approval' } })
        await f.db.agent.update({ where: { id: home.agent.id }, data: { status: 'waiting_approval' } })
        const unrelated = await f.db.run.create({ data: { agentId: home.agent.id, threadId: home.thread.id,
          principalUserId: f.humans[0]!.id, status: 'waiting_input' } })
        const task = await f.db.task.create({ data: { organizationId: f.org.id, projectId: home.project.id,
          runId: home.run.id, agentId: home.agent.id, title: 'Private parked task', status: 'in_progress' } })
        const board = await f.db.board.create({ data: { organizationId: f.org.id, projectId: home.project.id,
          name: 'Own archived snapshot', position: 0 } })
        const archived = await f.db.task.create({ data: { organizationId: f.org.id, projectId: home.project.id,
          boardId: board.id, runId: home.run.id, agentId: home.agent.id, title: 'Frozen archived task',
          status: 'in_progress' } })
        await f.db.board.update({ where: { id: board.id }, data: { archivedAt: new Date() } })
        const approval = await f.db.approvalRequest.create({ data: { organizationId: f.org.id,
          channelId: home.channel.id, runId: home.run.id, agentId: home.agent.id, taskId: task.id,
          requesterId: home.agent.id, action: 'tool.invoke', reason: 'Private reason',
          context: { private: 'Private tool arguments' }, resumeState: { private: 'Private continuation' },
          continuationToken: randomUUID(), expiresAt: past() } })
        return { approval, task, unrelated, archived }
      })
      const c = await f.claim('api_approval_expiry', rows.approval.id)
      await assert.rejects(f.broker.reduceApprovalExpiry(await c.cap(), { ...c.proof, targetId: rows.unrelated.id }))
      assert.deepEqual(await f.broker.reduceApprovalExpiry(await c.cap(), { ...c.proof }), { changed: true })
      await f.scoped(0, async () => {
        const current = await f.db.approvalRequest.findUniqueOrThrow({ where: { id: rows.approval.id } })
        assert.equal(current.status, 'expired')
        assert.deepEqual(current.context, rows.approval.context)
        assert.deepEqual(current.resumeState, rows.approval.resumeState)
        assert.equal((await f.db.run.findUniqueOrThrow({ where: { id: home.run.id } })).status, 'failed')
        assert.equal((await f.db.task.findUniqueOrThrow({ where: { id: rows.task.id } })).status, 'failed')
        assert.deepEqual(await f.db.task.findUniqueOrThrow({ where: { id: rows.archived.id } }), rows.archived)
        assert.equal((await f.db.agent.findUniqueOrThrow({ where: { id: home.agent.id } })).status, 'idle')
        assert.deepEqual(await f.db.run.findUniqueOrThrow({ where: { id: rows.unrelated.id } }), rows.unrelated)
      })
      for (const proof of [1, 2]) await f.scoped(proof, async () => {
        assert.equal(await f.db.approvalRequest.findUnique({ where: { id: rows.approval.id } }), null)
      })
      await assert.rejects(f.broker.reduceApprovalExpiry(await c.cap(), { ...c.proof }))
    })
    await t.test('temporary login expiry revokes the exact grant and waits for real provider release', async () => {
      const rows = await f.scoped(0, async () => {
        const run = await f.db.run.create({ data: { agentId: home.agent.id, threadId: home.thread.id,
          principalUserId: f.humans[0]!.id, status: 'waiting_input' } })
        const connection = await f.db.cloudBrowserConnection.create({ data: { organizationId: f.org.id,
          scope: 'user', userId: f.humans[0]!.id, apiKeyRef: `fixture_key_${randomUUID()}`,
          createdByUserId: f.humans[0]!.id, projectId: 'opaque provider project' } })
        const session = await f.db.cloudBrowserSession.create({ data: { organizationId: f.org.id,
          connectionId: connection.id, agentId: home.agent.id, threadId: home.thread.id, runId: run.id,
          status: 'active', browserbaseSessionId: `provider_${randomUUID()}`, expiresAt: new Date(Date.now() + 60_000),
          connectCapabilityCiphertext: 'PRIVATE PROVIDER CAPABILITY', originGate: { private: 'original origin gate' } } })
        const grant = await f.db.browserPersonalAccessGrant.create({ data: { organizationId: f.org.id,
          userId: f.humans[0]!.id, agentId: home.agent.id, runId: run.id, threadId: home.thread.id,
          sessionId: session.id, status: 'active', origins: ['https://fixture.invalid'],
          expiresAt: new Date(Date.now() + 60_000) } })
        const message = await f.db.message.create({ data: { threadId: home.thread.id, agentId: home.agent.id,
          role: 'assistant', content: 'Private temporary login' } })
        const card = await f.db.agentCard.create({ data: { organizationId: f.org.id, channelId: home.channel.id,
          threadId: home.thread.id, agentId: home.agent.id, runId: run.id, waitRunId: run.id, messageId: message.id,
          respondentUserIds: [f.humans[0]!.id], spec: { private: 'Original card content' }, expiresAt: past(),
          browserLogin: { grantId: grant.id, mode: 'temporary', origins: grant.origins, service: 'Own fixture' } } })
        return { card, session, grant, run }
      })
      const c = await f.claim('api_agent_card_expiry', rows.card.id)
      assert.equal(c.target.sourceVariant, 'temporary_login')
      assert.deepEqual(await f.broker.reduceAgentCardExpiry(await c.cap(), { ...c.proof }), { changed: true })
      await f.scoped(0, async () => {
        const card = await f.db.agentCard.findUniqueOrThrow({ where: { id: rows.card.id } })
        assert.equal(card.status, 'expired')
        assert.deepEqual(card.spec, rows.card.spec)
        assert.deepEqual(card.browserLogin, rows.card.browserLogin)
        const grant = await f.db.browserPersonalAccessGrant.findUniqueOrThrow({ where: { id: rows.grant.id } })
        assert.equal(grant.status, 'expired')
        assert.ok(grant.revokedAt)
        assert.equal((await f.db.run.findUniqueOrThrow({ where: { id: rows.run.id } })).status, 'cancelled')
        const session = await f.db.cloudBrowserSession.findUniqueOrThrow({ where: { id: rows.session.id } })
        assert.equal(session.status, 'releasing')
        assert.equal(session.connectCapabilityCiphertext, null)
        assert.equal(session.originGate, null)
        assert.equal(session.browserbaseSessionId, rows.session.browserbaseSessionId)
        assert.equal(session.endedAt, null)
      })
      await assert.rejects(f.native.query('SELECT browserbase_session_id FROM cloud_browser_sessions'))
    })
    await t.test('ordinary card expiry cannot cancel a parked run or consume private spec fields', async () => {
      const row = await f.scoped(0, async () => {
        const message = await f.db.message.create({ data: { threadId: home.thread.id, agentId: home.agent.id,
          role: 'assistant', content: 'Private ordinary card' } })
        return f.db.agentCard.create({ data: { organizationId: f.org.id, channelId: home.channel.id,
          threadId: home.thread.id, agentId: home.agent.id, runId: home.run.id, messageId: message.id,
          respondentUserIds: [f.humans[0]!.id], spec: { private: 'Original ordinary card' }, expiresAt: past() } })
      })
      const c = await f.claim('api_agent_card_expiry', row.id)
      assert.equal(c.target.sourceVariant, 'primary')
      assert.deepEqual(await f.broker.reduceAgentCardExpiry(await c.cap(), { ...c.proof }), { changed: true })
      const current = await f.scoped(0, () => f.db.agentCard.findUniqueOrThrow({ where: { id: row.id } }))
      assert.equal(current.status, 'expired')
      assert.deepEqual(current.spec, row.spec)
    })
    await t.test('presence expiry deletes only the original old heartbeat and refuses renewal substitution', async () => {
      const rows = await f.scoped(0, async () => {
        const data = { organizationId: f.org.id, userId: f.humans[0]!.id, heartbeatSequence: 1n }
        const old = await f.db.userPushSurfacePresence.create({ data: { ...data, clientId: randomUUID(),
          lastSeenAt: past(180_000) } })
        const fresh = await f.db.userPushSurfacePresence.create({ data: { ...data, clientId: randomUUID(),
          lastSeenAt: new Date() } })
        return { old, fresh }
      })
      const c = await f.claim('api_push_presence_expiry', rows.old.id)
      await f.scoped(0, () => f.db.userPushSurfacePresence.update({ where: { id: rows.old.id },
        data: { lastSeenAt: new Date(), heartbeatSequence: 2n } }))
      await assert.rejects(f.broker.reducePushPresenceExpiry(await c.cap(), { ...c.proof }))
      assert.equal(await c.settle(), true)
      await f.scoped(0, () => f.db.userPushSurfacePresence.update({ where: { id: rows.old.id },
        data: { lastSeenAt: past(180_000), heartbeatSequence: 3n } }))
      const renewed = await f.claim('api_push_presence_expiry', rows.old.id)
      assert.deepEqual(await f.broker.reducePushPresenceExpiry(await renewed.cap(), { ...renewed.proof }), {
        changed: true,
      })
      await f.scoped(0, async () => {
        assert.equal(await f.db.userPushSurfacePresence.findUnique({ where: { id: rows.old.id } }), null)
        assert.deepEqual(await f.db.userPushSurfacePresence.findUniqueOrThrow({ where: {
          id: rows.fresh.id,
        } }), rows.fresh)
      })
    })
    await t.test('a naturally expired sweep waiting on its exact target row cannot delete a private heartbeat', async () => {
      const row = await f.scoped(0, () => f.db.userPushSurfacePresence.create({ data: { organizationId: f.org.id,
        userId: f.humans[0]!.id, clientId: randomUUID(), heartbeatSequence: 1n, lastSeenAt: past(180_000) } }))
      const c = await f.claim('api_push_presence_expiry', row.id, 3)
      const blocker = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
      await blocker.connect()
      try {
        await blocker.query('BEGIN')
        await blocker.query(`SELECT 1 FROM security.sweep_target_refs WHERE id=(
          SELECT target_id FROM security.sweep_claim_receipts WHERE id=$1::uuid) FOR UPDATE`, [c.proof.receiptId])
        const refused = assert.rejects(f.broker.reducePushPresenceExpiry(await c.cap(), { ...c.proof }), {
          code: '42501',
        })
        await new Promise((resolve) => setTimeout(resolve, 100))
        const state = await f.fixture.$queryRawUnsafe<{ waiting: boolean }[]>(`SELECT EXISTS(
          SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'
           AND query LIKE 'SELECT security.dispatch_reduce_push_presence_expiry%') AS waiting`)
        assert.equal(state[0]?.waiting, true)
        await new Promise((resolve) => setTimeout(resolve, 3200))
        await blocker.query('COMMIT')
        await refused
      } finally { await blocker.query('ROLLBACK'); await blocker.end() }
      assert.deepEqual(await f.scoped(0, () => f.db.userPushSurfacePresence.findUniqueOrThrow({ where: {
        id: row.id,
      } })), row)
    })
    await t.test('local inference expiry and retained-frame erasure never read encrypted request or result bytes', async () => {
      const seeded = await f.scoped(0, async () => {
        const host = await f.db.localInferenceHost.create({ data: { organizationId: f.org.id,
          custodianUserId: f.humans[0]!.id, transport: 'desktop', displayLabel: 'Own host',
          publicKey: 'Owned fixture key', publicKeyFingerprint: randomUUID().replaceAll('-', '').padEnd(64, 'a') } })
        const binding = await f.db.agentLocalInferenceBinding.create({ data: { organizationId: f.org.id,
          agentId: home.agent.id, hostId: host.id, modelName: 'fixture', manifestDigest: 'a'.repeat(64),
          capabilitySnapshot: {}, numCtx: 1024, agentEditRevision: home.agent.updatedAt,
          preparedEditorUserId: f.humans[0]!.id, preparedEditorTokenVersion: 0, policyVersion: 1 } })
        const data = { organizationId: f.org.id, runId: home.run.id, hostId: host.id, bindingId: binding.id,
          runFence: '1', hostEpoch: 1, modelDigest: 'a'.repeat(64), requestDigest: 'b'.repeat(64),
          encryptedRequest: Buffer.from('PRIVATE MODEL REQUEST'), encryptedResult: Buffer.from('PRIVATE MODEL RESULT') }
        const expired = await f.db.localInferenceAttempt.create({ data: { ...data, invocationId: randomUUID(),
          deadlineAt: past() } })
        const terminal = await f.db.localInferenceAttempt.create({ data: { ...data, invocationId: randomUUID(),
          state: 'completed', terminalAt: past(7_200_000), deadlineAt: past(7_200_000) } })
        await f.db.localInferenceFrame.create({ data: { attemptId: terminal.id, dispatchFence: 1, sequence: 1,
          encryptedData: Buffer.from('PRIVATE FRAME'), digest: 'c'.repeat(64) } })
        const current = await f.db.localInferenceAttempt.create({ data: { ...data, invocationId: randomUUID(),
          deadlineAt: new Date(Date.now() + 60_000) } })
        const acknowledged = await f.db.localInferenceFrame.create({ data: { attemptId: current.id,
          dispatchFence: 1, sequence: 1, encryptedData: Buffer.from('PRIVATE OLD FRAME'), digest: 'd'.repeat(64),
          acknowledgedAt: past(7_200_000) } })
        const unacknowledged = await f.db.localInferenceFrame.create({ data: { attemptId: current.id,
          dispatchFence: 1, sequence: 2, encryptedData: Buffer.from('PRIVATE NEW FRAME'), digest: 'e'.repeat(64) } })
        return { expired, terminal, current, acknowledged, unacknowledged }
      })
      for (const [key, variant] of [[seeded.expired.id, 'primary'], [seeded.terminal.id, 'terminal_attempt'],
        [seeded.acknowledged.id, 'acknowledged_frame']]) {
        const c = await f.claim('api_local_inference_expiry', key!)
        assert.equal(c.target.sourceVariant, variant)
        assert.deepEqual(await f.broker.reduceLocalInferenceExpiry(await c.cap(), { ...c.proof }), { changed: true })
      }
      await f.scoped(0, async () => {
        const expired = await f.db.localInferenceAttempt.findUniqueOrThrow({ where: { id: seeded.expired.id } })
        assert.equal(expired.state, 'expired')
        assert.equal(expired.failureReason, 'deadline_exceeded')
        assert.deepEqual(expired.encryptedRequest, seeded.expired.encryptedRequest)
        assert.deepEqual(expired.encryptedResult, seeded.expired.encryptedResult)
        assert.equal(await f.db.localInferenceAttempt.findUnique({ where: { id: seeded.terminal.id } }), null)
        assert.equal(await f.db.localInferenceFrame.findUnique({ where: { id: seeded.acknowledged.id } }), null)
        assert.deepEqual(await f.db.localInferenceAttempt.findUniqueOrThrow({ where: { id: seeded.current.id } }),
          seeded.current)
        assert.deepEqual(await f.db.localInferenceFrame.findUniqueOrThrow({ where: { id: seeded.unacknowledged.id } }),
          seeded.unacknowledged)
      })
      for (const sql of ['SELECT encrypted_request FROM local_inference_attempts',
        'SELECT encrypted_data FROM local_inference_frames', 'SELECT spec FROM agent_cards',
        'SELECT context FROM approval_requests']) await assert.rejects(f.native.query(sql), { code: '42501' })
    })
  } finally { await f.close() }
})
