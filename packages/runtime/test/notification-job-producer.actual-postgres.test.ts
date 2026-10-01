import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TeamScopeError } from '@nessie/db'
import { consumeOriginalNotificationProducer, readCurrentTeamNotificationRecipient,
  readOriginalNotificationAttentionTarget, recheckCurrentTeamNotificationRecipient,
  runWithCurrentTeamNotificationRecipient, withTeamAuthority, captureConfiguredSourceAuthority } from '@nessie/runtime'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createCredentialTeamAdmission } from '../../../api/src/services/credential-team-admission.js'
import { mintAgentAccessCredential } from '../../../api/src/services/mcp-agent/agent-credential.js'
import { mintVoiceDeviceCredential } from '../../../api/src/services/voice/voice-device-credential.js'
import { notificationWorkerFixture } from '../../../worker/test/helpers/notification-worker-fixture.js'

type Fixture = Awaited<ReturnType<typeof notificationWorkerFixture>>
let shared: Fixture | undefined
let beforeOriginalRefresh: (() => Promise<void>) | undefined
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const usingFixture = async (body: (f: Fixture) => Promise<void>) => {
  const f = shared
  assert.ok(f, 'This suite owns one actual process runtime and one fixture.')
  try { await body(f) } finally {
    await f.fixture.realtimeEvent.deleteMany({ where: { organizationId: f.org.id } })
    await f.fixture.userAlert.deleteMany({ where: { organizationId: f.org.id, kind: 'budget_alert' } })
    await f.fixture.budgetAlert.deleteMany({ where: { organizationId: f.org.id } })
    await f.offline.query('DELETE FROM security.notification_producer_commits WHERE organization_id=$1', [f.org.id])
  }
}
const counts = async (f: Fixture) => ({
  alerts: await f.fixture.userAlert.count({ where: { organizationId: f.org.id, kind: 'budget_alert' } }),
  events: await f.fixture.realtimeEvent.count({ where: { organizationId: f.org.id } }),
  permits: Number((await f.offline.query(`SELECT count(*) AS n FROM security.notification_producer_commits
    WHERE organization_id=$1`, [f.org.id])).rows[0].n),
})
const produce = async (f: Fixture, before?: () => Promise<void>) => {
  const recipient = await readCurrentTeamNotificationRecipient(f.recipient.userId)
  assert.ok(recipient, 'The genuine job must capture its actual registered recipient.')
  await before?.()
  return runWithCurrentTeamNotificationRecipient(recipient, () => f.db.$transaction(async (tx) => {
    await consumeOriginalNotificationProducer()
    const marker = await tx.budgetAlert.create({ data: { organizationId: f.org.id, scopeType: 'team',
      scopeId: f.teams[0]!.id, period: 'monthly', periodStart: new Date('2026-09-01'),
      kind: 'threshold', percentUsed: 85 } })
    const alert = await tx.userAlert.create({ data: { organizationId: f.org.id, userId: f.recipient.userId,
      kind: 'budget_alert', budgetAlertId: marker.id, eventKey: randomUUID() } })
    await tx.realtimeEvent.create({ data: { organizationId: f.org.id,
      recipientUserId: f.recipient.userId, eventType: 'alert.read', payload: {
        message: { event: 'alert.read', data: { userId: f.recipient.userId,
          alertIds: [alert.id], readAt: new Date().toISOString() } },
        scopes: [{ kind: 'user', userId: f.recipient.userId }],
      }, idempotencyKey: randomUUID() } })
    await recheckCurrentTeamNotificationRecipient()
    return alert.id
  }))
}
type ExecutionBase = { agentId: string; channelId: string; threadId: string; messageId: string; triggerId: string }
let executionBase: ExecutionBase | undefined
const seedExecution = async (f: Fixture) => f.run(async () => {
  const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
  if (!executionBase) {
    const agent = await f.db.agent.create({ data: { ...own, name: 'Original configured private notification',
      agentKind: 'personal_assistant', ownerUserId: f.author.userId, visibility: 'private',
      delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only', systemManaged: true } })
    const channel = await f.db.channel.create({ data: { ...own, projectId: f.project.id,
      label: 'Original private notification', slug: randomUUID(), type: 'dm', visibility: 'private',
      systemChannelType: 'personal_assistant', dmKey: `pa:${f.org.id}:${f.author.userId}` } })
    await f.db.channelMember.create({ data: { ...own, channelId: channel.id, userId: f.author.userId } })
    await f.db.agentBinding.create({ data: { ...own, agentId: agent.id, channelId: channel.id,
      principalUserId: f.author.userId } })
    const thread = await f.db.thread.create({ data: { ...own, channelId: channel.id } })
    const message = await f.db.message.create({ data: { ...own, threadId: thread.id, userId: f.author.userId,
      role: 'user', content: 'Publish the authorized original private notification.' } })
    const trigger = await f.db.agentTrigger.create({ data: { ...own, agentId: agent.id,
      targetChannelId: channel.id, targetThreadId: thread.id, type: 'scheduled', enabled: true } })
    executionBase = { agentId: agent.id, channelId: channel.id, threadId: thread.id,
      messageId: message.id, triggerId: trigger.id }
  }
  const base = executionBase
  const run = await f.db.run.create({ data: { ...own, agentId: base.agentId, threadId: base.threadId,
    triggerId: base.triggerId, principalUserId: f.author.userId, status: 'running', executorToken: randomUUID() } })
  const task = await f.db.task.create({ data: { ...own, agentId: base.agentId,
    projectId: f.project.id, runId: run.id } })
  const payload = RunExecuteJobPayloadSchema.strict().parse({
    actorContext: { actor: { actorType: 'user', actorId: f.author.userId, roles: ['owner'] },
      tenant: { organizationId: own.organizationId, teamId: own.teamId, projectId: f.project.id },
      actionContext: { requestId: randomUUID() } },
    agentId: base.agentId, messageId: base.messageId, runId: run.id, taskId: task.id, threadId: base.threadId,
  })
  return { ...base, run, task, payload }
})

test('actual notification jobs retain original authors without author-side private content access',
  { timeout: 240_000 }, async (t) => {
    shared = await notificationWorkerFixture({ beforeUoaRequest: async (request) => {
      if (new URL(String(request)).pathname === '/auth/token') await beforeOriginalRefresh?.()
    } })
    try {
    await t.test('attention discovery requires a genuine original claim and returns only its native target', () =>
      usingFixture(async (f) => {
        await assert.rejects(readOriginalNotificationAttentionTarget(), TeamScopeError)
        await assert.rejects(f.run(readOriginalNotificationAttentionTarget), TeamScopeError)
        await f.runJob(async () => {
          assert.equal(await f.prisma.userAlert.findUnique({ where: { id: f.alert.id } }), null)
          const target = await readOriginalNotificationAttentionTarget()
          assert.deepEqual(target, { alertId: f.alert.id, organizationId: f.org.id,
            teamId: f.teams[0]!.id, userId: f.recipient.userId })
          assert.ok(Object.isFrozen(target))
          assert.deepEqual(await Reflect.apply(readOriginalNotificationAttentionTarget, undefined,
            [{ alertId: randomUUID(), organizationId: f.org.id, teamId: f.teams[1]!.id }]), target)
        })
      }))
    await t.test('a genuine interactive attention claim commits in its independently admitted recipient transaction', () =>
      usingFixture(async (f) => {
        const id = await f.runJob(() => produce(f))
        assert.deepEqual(await counts(f), { alerts: 1, events: 1, permits: 1 })
        assert.equal(await f.run(() => f.db.userAlert.findUnique({ where: { id } })), null)
        assert.ok(await f.runAs(f.recipient, () => f.db.userAlert.findUnique({ where: { id } })))
      }))
    await t.test('the exact configured private execution commits using its own canonical parents', () =>
      usingFixture(async (f) => {
        const current = await seedExecution(f)
        await f.runConfiguredExecution(current.payload, () => produce(f))
        assert.deepEqual(await counts(f), { alerts: 1, events: 1, permits: 1 })
      }))
    for (const kind of ['agent_credential', 'voice_credential'] as const) {
      await t.test(`${kind} commits only while its actual issuing source remains active`, () =>
        usingFixture(async (f) => {
          const installation = kind === 'voice_credential' ? await f.fixture.voiceInstallation.create({
            data: { organizationId: f.org.id, userId: f.author.userId, platform: 'ios' },
          }) : null
          const minted = await f.run(async () => kind === 'agent_credential'
            ? await mintAgentAccessCredential(f.db, { organizationId: f.org.id, teamId: f.teams[0]!.id,
              projectId: f.project.id, userId: f.author.userId, label: 'Original notification source',
              scopes: ['documents_read'] })
            : await mintVoiceDeviceCredential(f.db, { organizationId: f.org.id, teamId: f.teams[0]!.id,
              projectId: f.project.id, userId: f.author.userId, installationId: installation!.id,
              sessionId: f.author.sid, tokenVersion: 0 }))
          try {
            const admitted = await createCredentialTeamAdmission(kind, { ...f.deps, settings: f.settings,
              uoaConfigured: true })(minted.token)
            assert.equal(admitted.authority.scope.authorityKind, kind)
            await withTeamAuthority(admitted.authority, () => produce(f))
            assert.deepEqual(await counts(f), { alerts: 1, events: 1, permits: 1 })
            await f.fixture.realtimeEvent.deleteMany({ where: { organizationId: f.org.id } })
            await f.fixture.userAlert.deleteMany({ where: { organizationId: f.org.id, kind: 'budget_alert' } })
            await f.fixture.budgetAlert.deleteMany({ where: { organizationId: f.org.id } })
            await f.offline.query('DELETE FROM security.notification_producer_commits WHERE organization_id=$1', [f.org.id])
            let retired = false
            await assert.rejects(withTeamAuthority(admitted.authority, () => produce(f, async () => {
              if (kind === 'agent_credential') await f.fixture.agentAccessCredential.update({
                where: { id: minted.credential.id }, data: { revokedAt: new Date() },
              })
              else await f.fixture.voiceDeviceCredential.update({ where: { id: minted.credential.id },
                data: { revokedAt: new Date() } })
              retired = true
            })))
            assert.ok(retired, 'The actual native credential must retire before the producer is refused.')
            assert.deepEqual(await counts(f), { alerts: 0, events: 0, permits: 0 })
          } finally {
            if (kind === 'agent_credential') await f.fixture.agentAccessCredential.delete({ where: { id: minted.credential.id } })
            else await f.fixture.voiceDeviceCredential.delete({ where: { id: minted.credential.id } })
            await f.offline.query('DELETE FROM security.credential_authority_bindings WHERE credential_id=$1', [minted.credential.id])
            if (installation) await f.fixture.voiceInstallation.delete({ where: { id: installation.id } })
          }
        }))
    }
    await t.test('an original private binding refuses another same-Team principal before its identity changes', () =>
      usingFixture(async (f) => {
        const current = await seedExecution(f)
        const binding = await f.run(() => f.db.agentBinding.findFirstOrThrow({
          where: { agentId: current.agentId, channelId: current.channelId },
          select: { id: true, principalUserId: true },
        }))
        assert.equal(binding.principalUserId, f.author.userId)
        await assert.rejects(f.run(() => f.db.agentBinding.update({ where: { id: binding.id },
          data: { principalUserId: f.recipient.userId } })))
        assert.equal((await f.fixture.agentBinding.findUniqueOrThrow({ where: { id: binding.id },
          select: { principalUserId: true } })).principalUserId, f.author.userId)
        assert.deepEqual(await counts(f), { alerts: 0, events: 0, permits: 0 })
      }))
    for (const changed of ['private_owner', 'task_parent', 'member_cardinality',
      'native_payload'] as const) {
      await t.test(`a captured ${changed} cannot be replaced by a later same-Team source`, () =>
        usingFixture(async (f) => {
          const current = await seedExecution(f)
          let mutated = false, addedMember: string | undefined
          try {
            await assert.rejects(f.runConfiguredExecution(current.payload, (jobId) => produce(f, async () => {
              if (changed === 'private_owner') await f.fixture.agent.update({ where: { id: current.agentId },
                data: { ownerUserId: f.recipient.userId } })
              if (changed === 'task_parent') {
                const parent = await f.fixture.run.create({ data: { organizationId: f.org.id, teamId: f.teams[0]!.id,
                  isolationState: 'active', agentId: current.agentId, threadId: current.threadId,
                  principalUserId: f.author.userId, status: 'running', executorToken: randomUUID() } })
                await f.fixture.task.update({ where: { id: current.task.id }, data: { runId: parent.id } })
              }
              if (changed === 'member_cardinality') addedMember = (await f.fixture.channelMember.create({
                data: { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active',
                  channelId: current.channelId, userId: f.recipient.userId },
              })).id
              if (changed === 'native_payload') assert.equal((await f.offline.query(`UPDATE queue_jobs
                SET payload=jsonb_set(payload,'{interactive}','true'::jsonb) WHERE id=$1 AND organization_id=$2`,
              [jobId, f.org.id])).rowCount, 1)
              mutated = true
            })))
            assert.ok(mutated, 'The real parent change must win before the producer is refused.')
            assert.deepEqual(await counts(f), { alerts: 0, events: 0, permits: 0 })
          } finally {
            if (changed === 'private_owner') await f.fixture.agent.update({ where: { id: current.agentId },
              data: { ownerUserId: f.author.userId } })
            if (addedMember) await f.fixture.channelMember.delete({ where: { id: addedMember } })
          }
        }))
    }
    await t.test('a new channel member during the original UOA refresh cannot enter the pre-await snapshot', () =>
      usingFixture(async (f) => {
        const current = await seedExecution(f), reached = deferred(), release = deferred()
        beforeOriginalRefresh = async () => { reached.resolve(); await release.promise }
        const pending = f.runConfiguredExecution(current.payload, () => produce(f))
        const refused = assert.rejects(pending)
        void refused.catch(() => {})
        let addedMember: string | undefined
        try {
          await Promise.race([reached.promise, pending])
          addedMember = (await f.fixture.channelMember.create({ data: { organizationId: f.org.id,
            teamId: f.teams[0]!.id, isolationState: 'active', channelId: current.channelId,
            userId: f.recipient.userId } })).id
        } finally { beforeOriginalRefresh = undefined; release.resolve() }
        try {
          await refused
          assert.ok(addedMember)
          assert.deepEqual(await counts(f), { alerts: 0, events: 0, permits: 0 })
        } finally { if (addedMember) await f.fixture.channelMember.delete({ where: { id: addedMember } }) }
      }))
    for (const retire of [false, true]) {
      await t.test(`a genuine configured sweep ${retire ? 'refuses its retired source' : 'commits only its original recipient'}`, () =>
        usingFixture(async (f) => {
          const current = await seedExecution(f)
          await f.run(async () => {
            const trigger = await f.db.agentTrigger.update({ where: { id: current.triggerId },
              data: { nextRunAt: new Date(Date.now() - 60_000), status: 'active', enabled: true } })
            await captureConfiguredSourceAuthority('agent_trigger', trigger.id, trigger.sourceAuthorityGeneration)
          })
          let reached = false, retired = false
          const sweep = f.runScheduledSweep(async (target, authority) => {
            assert.equal(target.id, current.triggerId)
            reached = true
            await authority.runWithFreshClaimAuthority(() => produce(f, retire ? async () => {
              await f.fixture.agentTrigger.update({ where: { id: current.triggerId },
                data: { sourceAuthorityGeneration: { increment: 1 } } })
              retired = true
            } : undefined))
          })
          try {
            if (retire) await assert.rejects(sweep)
            else await sweep
            assert.ok(reached, 'The actual DISPATCH target must reach its original admitted sweep.')
            assert.equal(retired, retire)
            assert.deepEqual(await counts(f), retire ? { alerts: 0, events: 0, permits: 0 }
              : { alerts: 1, events: 1, permits: 1 })
          } finally {
            await f.fixture.agentTrigger.update({ where: { id: current.triggerId },
              data: { nextRunAt: new Date(Date.now() + 3_600_000) } })
          }
        }))
    }
    for (const retired of ['source_generation', 'executor_token', 'original_claim'] as const) {
      await t.test(`held configured ${retired} retirement leaves no recipient effects or permit`, () =>
        usingFixture(async (f) => {
          const current = await seedExecution(f)
          await assert.rejects(f.runConfiguredExecution(current.payload, (jobId) => produce(f, async () => {
            if (retired === 'source_generation') await f.fixture.agentTrigger.update({ where: { id: current.triggerId },
              data: { sourceAuthorityGeneration: { increment: 1 } } })
            if (retired === 'executor_token') await f.fixture.run.update({ where: { id: current.run.id },
              data: { executorToken: randomUUID() } })
            if (retired === 'original_claim') assert.equal((await f.offline.query(`UPDATE security.job_claim_receipts
              SET settled_at=clock_timestamp() WHERE queue_job_id=$1 AND organization_id=$2 AND settled_at IS NULL`,
            [jobId, f.org.id])).rowCount, 1)
          })))
          assert.deepEqual(await counts(f), { alerts: 0, events: 0, permits: 0 })
        }))
    }
    } finally { const f = shared; shared = undefined; await f.close() }
  })
