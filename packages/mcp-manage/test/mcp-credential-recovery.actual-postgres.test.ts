import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TeamScopeError } from '@nessie/db'
import { assertOriginalMcpCredentialUse, captureOriginalMcpCredentialUse, encryptWithKeyRing,
  AT_REST_SECRET_PURPOSE, toEncryptionKeyRing,
  readOriginalMcpExecution,
  type OriginalMcpCredentialUse } from '@nessie/runtime'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { recordMcpCredentialFailure, recordTriggerMcpDependency } from '../src/mcp-credential-health.js'
import { createPgSecretStore } from '../src/mcp-oauth-secret-store.js'
import { loadMcpRunScopeContext, isMcpRegistryRowExposed } from '../src/mcp-tool-access.js'
import { notificationWorkerFixture } from '../../../worker/test/helpers/notification-worker-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

test('the actual original connector rejection commits only its private recovery and final self-pause',
  { timeout: 240_000 }, async (t) => {
    const f = await notificationWorkerFixture()
    const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
    const store = createPgSecretStore(f.db, 'original-recovery-fixture-only')
    const userId = f.author.userId
    const home = await f.run(async () => {
      const agent = await f.db.agent.create({ data: { ...own, name: 'Original rejected connection owner',
        agentKind: 'personal_assistant', ownerUserId: userId, visibility: 'private',
        delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only', systemManaged: true } })
      const channel = await f.db.channel.create({ data: { ...own, projectId: f.project.id,
        label: 'Original recovery room', slug: randomUUID(), type: 'dm', visibility: 'private',
        systemChannelType: 'personal_assistant', dmKey: `pa:${own.organizationId}:${userId}` } })
      await f.db.channelMember.create({ data: { channelId: channel.id, userId } })
      await f.db.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id, principalUserId: userId } })
      const thread = await f.db.thread.create({ data: { channelId: channel.id, agentId: agent.id } })
      const message = await f.db.message.create({ data: { threadId: thread.id, userId, role: 'user',
        content: 'Use my original connection for this routine.' } })
      return { agent, channel, thread, message }
    })
    const connection = () => f.run(async () => {
      const entry = await f.db.mcpCatalogEntry.create({ data: { ...own, dataKind: 'TEAM_CATALOG_ENTRY',
        ownerUserId: userId, createdBy: userId, name: `recovery-${randomUUID()}`, label: 'Original private app',
        description: 'Private controlled provider', protocol: 'http', authMethod: 'bearer',
        authConfig: { method: 'bearer' }, status: 'published', visibility: 'private',
        defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } } })
      const ref = await store.put({ accessToken: 'ORIGINAL-PRIVATE-REJECTION-SENTINEL' })
      const instance = await f.db.mcpServerInstance.create({ data: { ...own, catalogEntryId: entry.id,
        scopeType: 'user', scopeId: userId, credentialRef: ref, installedBy: userId, lifecycleState: 'active' } })
      return { entry, instance, ref }
    })
    const execution = () => f.run(async () => {
      const trigger = await f.db.agentTrigger.create({ data: { agentId: home.agent.id, type: 'manual',
        config: { authorUserId: userId, createdByUserId: userId },
        targetChannelId: home.channel.id, targetThreadId: home.thread.id, scopeProjectId: f.project.id } })
      const run = await f.db.run.create({ data: { agentId: home.agent.id, threadId: home.thread.id,
        triggerId: trigger.id, principalUserId: userId, status: 'running', executorToken: randomUUID() } })
      const task = await f.db.task.create({ data: { organizationId: own.organizationId, runId: run.id,
        agentId: home.agent.id, projectId: f.project.id, ownerUserId: userId } })
      const work = await f.db.agentTicketWork.create({ data: { organizationId: own.organizationId,
        triggerId: trigger.id, agentId: home.agent.id, taskId: task.id, projectId: f.project.id,
        threadId: home.thread.id, startedByUserId: userId, status: 'active' } })
      const payload = RunExecuteJobPayloadSchema.strict().parse({
        actorContext: { actor: { actorType: 'agent', actorId: home.agent.id },
          tenant: { organizationId: own.organizationId, teamId: own.teamId, projectId: f.project.id,
            channelId: home.channel.id }, actionContext: { requestId: randomUUID(), effectiveUserId: userId,
            agentId: home.agent.id, threadId: home.thread.id, taskId: task.id } },
        agentId: home.agent.id, messageId: home.message.id, runId: run.id, taskId: task.id, threadId: home.thread.id,
      })
      return { trigger, run, task, work, payload }
    })
    const capture = (current: Awaited<ReturnType<typeof connection>>, triggerId?: string) =>
      captureOriginalMcpCredentialUse({ instanceId: current.instance.id, credentialRef: current.ref, triggerId })
    try {
      await t.test('a copied use grants no write; explicit original human health creates no conversation card', async () => {
        const current = await connection()
        await f.run(async () => {
          const use = await capture(current)
          await assert.rejects(recordMcpCredentialFailure(f.db, { ...use } as OriginalMcpCredentialUse), TeamScopeError)
          assert.equal(await recordTriggerMcpDependency(f.db, use), true)
          await recordMcpCredentialFailure(f.db, use)
          await recordMcpCredentialFailure(f.db, use)
          assert.equal(await recordTriggerMcpDependency(f.db, use), false)
          assert.equal(await f.db.mcpCredentialFailure.count({ where: { instanceId: current.instance.id } }), 1)
          assert.equal(await f.db.agentAppConnectionRequest.count({ where: { mcpInstanceId: current.instance.id } }), 0)
        })
        await f.runAs(f.recipient, async () => {
          assert.equal(await f.db.mcpCredentialFailure.count({ where: { instanceId: current.instance.id } }), 0)
          await assert.rejects(capture(current), TeamScopeError)
        })
      })
      await t.test('two actual routines of one rejected epoch retain the first failure and each own recovery source', async () => {
        const current = await connection()
        type FailureProof = { id: string; useReceiptId: string | null; originalAuthorityRef: string | null }
        let originalFailure: FailureProof | null = null
        for (let index = 0; index < 2; index += 1) {
          const source = await execution()
          let epoch = ''
          let receiptId = ''
          let published = 0
          await f.runConfiguredExecution(source.payload, async () => {
            const execution = await readOriginalMcpExecution()
            const runtimeContext = { agentKind: 'personal_assistant' as const, channelId: home.channel.id }
            const scope = await loadMcpRunScopeContext(f.prisma, source.payload.actorContext, runtimeContext, execution)
            assert.deepEqual(scope.accessibleTeamIds, [own.teamId])
            assert.equal(scope.effectiveUserId, userId)
            assert.equal(isMcpRegistryRowExposed(null, 'fixture-row', {
              scopeType: 'user', scopeId: userId,
            }, scope, {}, [], home.agent.id, 'fixture-fingerprint'), true)
            for (const actorContext of [
              { ...source.payload.actorContext, tenant: { ...source.payload.actorContext.tenant,
                teamId: f.teams[1]!.id } },
              { ...source.payload.actorContext, actionContext: { ...source.payload.actorContext.actionContext,
                effectiveUserId: f.recipient.userId } },
            ]) await assert.rejects(
              loadMcpRunScopeContext(f.prisma, AuthorizedActionContextSchema.parse(actorContext),
                runtimeContext, execution), TeamScopeError,
            )
            await assert.rejects(loadMcpRunScopeContext(f.prisma, source.payload.actorContext,
              runtimeContext, { ...execution } as typeof execution), TeamScopeError)
            const use = await capture(current, source.trigger.id)
            const metadata = await assertOriginalMcpCredentialUse(use)
            epoch = metadata.credentialEpoch; receiptId = metadata.useReceiptId
            assert.equal(await recordTriggerMcpDependency(f.prisma, use), index === 0)
            await recordMcpCredentialFailure(f.prisma, use, {
              realtime: { publishWs: async () => { published += 1 } },
            })
            // The fixed transaction may finish its own source retirement; a
            // subsequent content operation cannot re-admit that retired source.
            await assert.rejects(assertOriginalMcpCredentialUse(use), TeamScopeError)
          })
          assert.equal(published, 0, 'A terminal card is persisted, never delivered through successor authority.')
          await f.run(async () => {
            const failure = await f.db.mcpCredentialFailure.findFirstOrThrow({
              where: { instanceId: current.instance.id },
            })
            if (originalFailure) {
              assert.equal(failure.id, originalFailure.id)
              assert.equal(failure.useReceiptId, originalFailure.useReceiptId)
              assert.equal(failure.originalAuthorityRef, originalFailure.originalAuthorityRef)
              assert.notEqual(failure.useReceiptId, receiptId)
            } else originalFailure = failure
            assert.equal(failure.credentialEpoch, epoch)
            const trigger = await f.db.agentTrigger.findUniqueOrThrow({ where: { id: source.trigger.id } })
            assert.equal(trigger.enabled, false); assert.equal(trigger.status, 'needs_reauthorization')
            assert.equal(trigger.healthReason, 'connector_credential_rejected'); assert.equal(trigger.healthRevision, 1)
            assert.equal(trigger.sourceAuthorityGeneration, source.trigger.sourceAuthorityGeneration + 1n)
            const dependency = await f.db.agentTriggerMcpDependency.findFirstOrThrow({ where: {
              triggerId: source.trigger.id, instanceId: current.instance.id, credentialEpoch: epoch } })
            assert.equal(dependency.pausedHealthRevision, 1)
            const cards = await f.db.agentAppConnectionRequest.findMany({ where: {
              originRunId: source.run.id, mcpInstanceId: current.instance.id, recoveryCredentialEpoch: epoch } })
            assert.equal(cards.length, 1)
            assert.equal(cards[0]!.requestedByUserId, userId); assert.equal(cards[0]!.threadId, home.thread.id)
            assert.equal(cards[0]!.agentId, home.agent.id); assert.equal(cards[0]!.recoveryUseReceiptId, receiptId)
            const work = await f.db.agentTicketWork.findUniqueOrThrow({ where: { id: source.work.id } })
            assert.equal(work.status, 'cancelled'); assert.equal(work.endedReason, 'trigger_disabled')
            assert.equal(await f.db.queueJob.count({ where: { topic: 'trigger.health-alert',
              idempotencyKey: `trigger-health:${source.trigger.id}:1` } }), 1)
          })
          await f.runAs(f.recipient, async () => {
            assert.equal(await f.db.agentAppConnectionRequest.count({ where: { originRunId: source.run.id } }), 0)
            assert.equal(await f.db.agentTriggerMcpDependency.count({ where: { triggerId: source.trigger.id } }), 0)
          })
        }
        assert.equal(await f.fixture.mcpCredentialFailure.count({ where: { instanceId: current.instance.id } }), 1)
      })
      for (const retirement of ['executor', 'receipt', 'epoch'] as const) {
        await t.test(`an original ${retirement} retired at the held provider boundary persists no recovery effect`, async () => {
          const current = await connection(), source = await execution()
          const reached = deferred(), release = deferred()
          let jobId = ''
          const pending = f.runConfiguredExecution(source.payload, async (id) => {
            jobId = id
            const use = await capture(current, source.trigger.id)
            reached.resolve(); await release.promise
            await recordMcpCredentialFailure(f.prisma, use)
          })
          const refused = assert.rejects(pending)
          try {
            await Promise.race([reached.promise, pending])
            if (retirement === 'executor') {
              await f.fixture.run.update({ where: { id: source.run.id }, data: { executorToken: randomUUID() } })
            }
            if (retirement === 'receipt') {
              assert.equal((await f.offline.query(`UPDATE security.job_claim_receipts SET settled_at=clock_timestamp()
                WHERE queue_job_id=$1 AND organization_id=$2 AND settled_at IS NULL`, [jobId, own.organizationId])).rowCount, 1)
            }
            if (retirement === 'epoch') {
              const encrypted = encryptWithKeyRing(toEncryptionKeyRing('original-recovery-fixture-only'),
                AT_REST_SECRET_PURPOSE.mcpOauth, JSON.stringify({ accessToken: 'CHANGED-PRIVATE-CREDENTIAL-EPOCH-SENTINEL' }))
              await f.run(() => f.db.mcpOAuthSecret.update({ where: { ref: current.ref },
                data: encrypted }))
            }
          } finally { release.resolve() }
          await refused
          assert.equal(await f.fixture.mcpCredentialFailure.count({ where: { instanceId: current.instance.id } }), 0)
          assert.equal(await f.fixture.agentAppConnectionRequest.count({ where: { originRunId: source.run.id } }), 0)
          const trigger = await f.fixture.agentTrigger.findUniqueOrThrow({ where: { id: source.trigger.id } })
          assert.equal(trigger.enabled, true)
          assert.equal((await f.fixture.agentTicketWork.findUniqueOrThrow({ where: { id: source.work.id } })).status, 'active')
        })
      }
    } finally {
      // Public fixture rows only. Permanent credential mint/use ledgers remain
      // reserved after the actual secret and conversation are removed.
      await f.fixture.agentAppConnectionRequest.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.agentTicketWork.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.agentTriggerMcpDependency.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpCredentialFailure.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpServerInstance.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpCatalogEntry.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpOAuthSecret.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.task.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.run.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.agentTrigger.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.message.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.thread.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.channel.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.agent.deleteMany({ where: { organizationId: own.organizationId } })
      await f.close()
    }
  })
