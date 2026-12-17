import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { HumanAuthorityDecision, HumanAuthorityScope } from '@nessie/runtime'

import { recordTriggerHealthFailure } from '../../src/control/trigger-health.js'
import { TriggerLaunchOriginError } from '../../src/control/trigger-origin.js'
import { AgentTodoScheduledConfigError } from '@nessie/team-admin'

// The health write decides whether a failure is NEW — which is what makes the
// alert fire exactly once per transition rather than once per sweep.
//
// It cannot assume an exclusive claim: the scheduler sweep and the retry poller
// both hold one, but `dispatchEventTriggers` fans out with no claim at all, so
// two events can fail the same trigger at the same instant. The decision
// therefore lives in the statement's WHERE clause rather than in a read
// followed by a write.
//
// In `test/db/` because it drives that global contention directly.
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = { organizationId: string; triggerId: string }

const seedActiveTrigger = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `health ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: 'c',
      slug: `c-${randomUUID()}`,
      organizationId: org.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'A', organizationId: org.id } })
  const trigger = await prisma.agentTrigger.create({
    data: {
      agentId: agent.id,
      config: { interval_minutes: 15 },
      targetChannelId: channel.id,
      targetThreadId: thread.id,
      type: 'interval',
    },
  })
  return { organizationId: org.id, triggerId: trigger.id }
}

const identityFailure = (): TriggerLaunchOriginError =>
  new TriggerLaunchOriginError(
    'uoa_identity_unverifiable',
    'its saved UnlikeOtherAI identity is missing or no longer valid',
  )

runDatabaseTest('a classified third scheduler failure preserves reauthorization', async () => {
  const { recordTriggerRunFailure } = await import('../../src/control/trigger-run.js')
  const prisma = new PrismaClient()
  const seed = await seedActiveTrigger(prisma)
  try {
    const { launchRevision } = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId } })
    for (const _index of [1, 2]) await prisma.agentTriggerDelivery.create({ data: {
      triggerId: seed.triggerId, launchRevision, source: 'scheduler', status: 'failed',
    } })
    await recordTriggerRunFailure(prisma, { triggerId: seed.triggerId, launchRevision,
      error: identityFailure(), source: 'scheduler', payload: {} })
    const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId } })
    assert.equal(trigger.status, 'needs_reauthorization')
    assert.equal(trigger.healthReason, 'uoa_identity_unverifiable')
    const events = await prisma.$queryRaw<{ topic: string }[]>`
      SELECT topic FROM queue_jobs WHERE idempotency_key LIKE ${'trigger-health:' + seed.triggerId + ':%'}`
    assert.deepEqual(events, [{ topic: 'trigger.health-alert' }])
  } finally {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE idempotency_key LIKE ${'trigger-health:' + seed.triggerId + ':%'}`
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('one failure is one transition, however many workers report it', async () => {
  const prisma = new PrismaClient()
  const seed = await seedActiveTrigger(prisma)

  try {
    // Four unclaimed reporters racing, as concurrent event fires would.
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        recordTriggerHealthFailure(prisma, {
          error: identityFailure(),
          triggerId: seed.triggerId,
        })),
    )

    const transitions = results.filter((result) => result !== null)
    assert.equal(
      transitions.length,
      1,
      'exactly one reporter may claim the transition, or the alert double-fires',
    )

    const row = await prisma.agentTrigger.findUniqueOrThrow({
      where: { id: seed.triggerId },
      select: { enabled: true, healthReason: true, healthRevision: true, status: true },
    })
    assert.equal(row.enabled, false, 'a failed schedule must be explicitly disabled')
    assert.equal(row.status, 'needs_reauthorization')
    assert.equal(row.healthReason, 'uoa_identity_unverifiable')
    assert.equal(row.healthRevision, 1, 'the revision advances once, not once per reporter')
    assert.equal(transitions[0]?.healthRevision, 1)
  } finally {
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('a schedule stuck in the same failure never re-notifies', async () => {
  const prisma = new PrismaClient()
  const seed = await seedActiveTrigger(prisma)

  try {
    const first = await recordTriggerHealthFailure(prisma, {
      error: identityFailure(),
      triggerId: seed.triggerId,
    })
    assert.notEqual(first, null, 'the first failure is a transition')

    // Ninety-six sweeps a day must not become ninety-six alerts.
    for (let sweep = 0; sweep < 3; sweep += 1) {
      const repeat = await recordTriggerHealthFailure(prisma, {
        error: identityFailure(),
        triggerId: seed.triggerId,
      })
      assert.equal(repeat, null, 'the same failure repeating is not a new transition')
    }

    const row = await prisma.agentTrigger.findUniqueOrThrow({
      where: { id: seed.triggerId },
      select: { healthRevision: true },
    })
    assert.equal(row.healthRevision, 1)
  } finally {
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('a vanished scheduled to-do template is an error with one durable alert', async () => {
  const prisma = new PrismaClient()
  const seed = await seedActiveTrigger(prisma)

  try {
    const missingTemplate = randomUUID()
    const first = await recordTriggerHealthFailure(prisma, {
      error: new AgentTodoScheduledConfigError(missingTemplate, seed.triggerId),
      triggerId: seed.triggerId,
    })
    const second = await recordTriggerHealthFailure(prisma, {
      error: new AgentTodoScheduledConfigError(missingTemplate, seed.triggerId),
      triggerId: seed.triggerId,
    })
    assert.equal(first?.status, 'error')
    assert.equal(second, null, 'the same broken config must not re-alert every sweep')
    const trigger = await prisma.agentTrigger.findUniqueOrThrow({
      select: { healthReason: true, healthRevision: true, status: true },
      where: { id: seed.triggerId },
    })
    assert.equal(trigger.status, 'error')
    assert.equal(trigger.healthReason, 'todo_template_invalid')
    assert.equal(trigger.healthRevision, 1)
  } finally {
    await prisma.$executeRawUnsafe(
      'DELETE FROM queue_jobs WHERE idempotency_key LIKE $1',
      `trigger-health:${seed.triggerId}:%`,
    )
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('a different failure after a repair is a fresh transition', async () => {
  const prisma = new PrismaClient()
  const seed = await seedActiveTrigger(prisma)

  try {
    await recordTriggerHealthFailure(prisma, {
      error: identityFailure(),
      triggerId: seed.triggerId,
    })

    // A different cause on the same trigger must be told, not swallowed.
    const second = await recordTriggerHealthFailure(prisma, {
      error: new TriggerLaunchOriginError(
        'channel_access_lost',
        'its saved user no longer has access to the target channel',
      ),
      triggerId: seed.triggerId,
    })
    assert.notEqual(second, null)
    assert.equal(second?.healthRevision, 2)
    assert.equal(second?.status, 'error', 'a lost channel is not repaired by reauthorizing')
  } finally {
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('the alert job commits with the transition, not after it', async () => {
  const prisma = new PrismaClient()
  const seed = await seedActiveTrigger(prisma)

  try {
    const transition = await recordTriggerHealthFailure(prisma, {
      error: identityFailure(),
      triggerId: seed.triggerId,
    })
    assert.notEqual(transition, null)

    // Writing health first and enqueuing afterwards left a window that
    // recreated the failure this whole change exists to kill: once the health
    // update commits the schedule is never swept again, and the guard makes the
    // next identical failure a no-op — so a crash in between lost the only
    // alert, permanently. The job must therefore be durable the moment the
    // transition is.
    const job = await prisma.queueJob.findFirst({
      where: {
        idempotencyKey: `trigger-health:${seed.triggerId}:${transition?.healthRevision}`,
        topic: 'trigger.health-alert',
      },
      select: { payload: true },
    })
    assert.notEqual(job, null, 'the transition must not be visible without its alert')

    const payload = job?.payload as Record<string, unknown> | undefined
    assert.equal(payload?.['triggerId'], seed.triggerId)
    assert.equal(payload?.['status'], 'needs_reauthorization')
    assert.equal(payload?.['healthRevision'], transition?.healthRevision)
  } finally {
    await prisma.$executeRawUnsafe(
      'DELETE FROM queue_jobs WHERE idempotency_key LIKE $1',
      `trigger-health:${seed.triggerId}:%`,
    )
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('replaying a circuit job after resume writes one bell alert in its original team', async () => {
  const { handleTriggerHealthAlert } = await import('../../src/control/trigger-health-dispatch.js')
  const { TriggerHealthAlertJobPayloadSchema } = await import('@nessie/schemas')
  const prisma = new PrismaClient()
  const seed = await seedActiveTrigger(prisma)
  const ids = [randomUUID(), randomUUID()]
  try {
    const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId },
      select: { launchRevision: true, targetChannel: { select: { teamId: true } } } })
    assert.ok(row.targetChannel)
    for (const id of ids) {
      await prisma.user.create({ data: { id, displayName: 'Schedule owner' } })
      await prisma.organizationMember.create({ data: {
        userId: id, organizationId: seed.organizationId, role: 'owner',
      } })
    }
    await prisma.teamMember.create({ data: { userId: ids[0]!, teamId: row.targetChannel.teamId, role: 'admin' } })
    await prisma.agentTriggerDelivery.createMany({ data: [1, 2, 3].map(() => ({
      triggerId: seed.triggerId, launchRevision: row.launchRevision, source: 'scheduler', status: 'failed',
    })) })
    const [job] = await prisma.$queryRaw<{ payload: unknown }[]>`
      SELECT payload FROM queue_jobs WHERE topic = 'trigger.circuit-alert' AND payload->>'triggerId' = ${seed.triggerId}
    `
    const payload = TriggerHealthAlertJobPayloadSchema.parse(job?.payload)
    await prisma.agentTrigger.update({ where: { id: seed.triggerId }, data: {
      enabled: true, status: 'active', healthRevision: { increment: 1 },
    } })
    await Promise.all([1, 2, 3].map(() => handleTriggerHealthAlert({
      prisma, encryptionKeyRing: { activeVersion: 'fixture', keys: { fixture: 'test-only' } },
    }, payload)))
    const alerts = await prisma.userAlert.findMany({
      where: { triggerId: seed.triggerId }, select: { userId: true, metadata: true },
    })
    assert.deepEqual(alerts, [{ userId: ids[0], metadata: { scheduledFailure: 'delivery_failed' } }])

    await prisma.userAlert.deleteMany({ where: { triggerId: seed.triggerId } })
    await prisma.agentTrigger.update({ where: { id: seed.triggerId }, data: {
      config: { visibilityRevision: randomUUID() },
    } })
    await handleTriggerHealthAlert({
      prisma, encryptionKeyRing: { activeVersion: 'fixture', keys: { fixture: 'test-only' } },
    }, payload)
    assert.equal(await prisma.userAlert.count({ where: { triggerId: seed.triggerId } }), 0)
  } finally {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE idempotency_key LIKE ${'trigger-health:' + seed.triggerId + ':%'}`
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: ids } } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('a bound circuit alert uses the saved authorizer and live selected-team authority', async () => {
  const { handleTriggerHealthAlert } = await import('../../src/control/trigger-health-dispatch.js')
  const prisma = new PrismaClient()
  const seed = await seedActiveTrigger(prisma)
  const userId = randomUUID()
  const creatorId = randomUUID()
  let assuranceId: string | undefined
  let creatorAssuranceId: string | undefined
  try {
    const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId },
      select: { targetChannel: { select: { id: true, teamId: true } } } })
    assert.ok(row.targetChannel)
    const { teamId } = row.targetChannel
    const uoaIdentity = { subject: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
      tokenVersion: 0, assuranceCredentialId: randomUUID() }
    await prisma.user.create({ data: { id: userId, uoaSub: uoaIdentity.subject } })
    await prisma.organization.update({ where: { id: seed.organizationId }, data: { externalOrgId: uoaIdentity.organizationId } })
    await prisma.team.update({ where: { id: teamId }, data: {
      externalOrgId: uoaIdentity.organizationId, externalTeamId: uoaIdentity.teamId,
    } })
    const origin = { userId, teamId, organizationId: seed.organizationId, uoaIdentity }
    const visibilityRevision = randomUUID()
    await prisma.agentTrigger.update({ where: { id: seed.triggerId }, data: {
      healthRevision: 1, config: { authorizerOrigin: origin, visibilityRevision },
    } })
    let eligible = false
    const admit = async (scope: HumanAuthorityScope): Promise<HumanAuthorityDecision> => {
      assert.deepEqual(scope, origin)
      return { status: 'allowed', recheckBy: new Date(Date.now() + 30_000), entitlements: {
        kind: 'uoa', organizationId: seed.organizationId, organizationRole: 'admin', userId,
        teamIds: eligible ? [teamId] : [], teamRoles: {},
      } }
    }
    const deps = { prisma, encryptionKeyRing: 'test-only', humanAuthorityAdmission: Object.assign(admit, {
      prepare: async () => { throw new Error('unexpected prepare') },
      consume: async () => { throw new Error('unexpected consume') },
    }) }
    const payload = { triggerId: seed.triggerId, healthRevision: 1, visibilityRevision,
      status: 'error', reason: 'consecutive_failures', scheduledFailure: 'delivery_failed' } as const
    await handleTriggerHealthAlert(deps, payload)
    assert.equal(await prisma.userAlert.count({ where: { triggerId: seed.triggerId } }), 0)
    eligible = true
    await handleTriggerHealthAlert(deps, payload)
    const alerts = await prisma.userAlert.findMany({ where: { triggerId: seed.triggerId }, select: { userId: true } })
    assert.deepEqual(alerts, [{ userId }])
    const creator = { createdByActorType: 'user', createdByActorId: creatorId }
    const template = await prisma.workflowTemplate.create({ data: { ...creator, organizationId: seed.organizationId, name: 'Scheduled workflow' } })
    const installation = await prisma.workflowInstallation.create({ data: { ...creator, organizationId: seed.organizationId,
      workflowTemplateId: template.id, workflowTemplateVersion: template.version, channelId: row.targetChannel.id } })
    const workflow = await prisma.agentTrigger.create({ data: { workflowInstallationId: installation.id, type: 'interval',
      status: 'error', enabled: false, healthReason: 'consecutive_failures', healthRevision: 1, config: { authorUserId: userId } } })
    const workflowPayload = { ...payload, triggerId: workflow.id, visibilityRevision: undefined }
    await assert.rejects(handleTriggerHealthAlert(deps, workflowPayload), { name: 'QueueRetryAfterError' })
    assert.equal(await prisma.userAlert.count({ where: { triggerId: workflow.id } }), 0)
    assuranceId = uoaIdentity.assuranceCredentialId
    await prisma.uoaAssuranceCredential.create({ data: { id: assuranceId, assuranceId: randomUUID(),
      subject: uoaIdentity.subject, organizationId: uoaIdentity.organizationId, teamId: uoaIdentity.teamId,
      tokenVersion: uoaIdentity.tokenVersion, ciphertext: 'fixture', iv: 'fixture', authTag: 'fixture',
      expiresAt: new Date(Date.now() + 60_000) } })
    eligible = false
    await assert.rejects(handleTriggerHealthAlert(deps, workflowPayload), { name: 'QueueRetryAfterError' })
    assert.equal(await prisma.userAlert.count({ where: { triggerId: workflow.id } }), 0)
    const creatorSubject = randomUUID()
    await prisma.user.create({ data: { id: creatorId, uoaSub: creatorSubject } })
    creatorAssuranceId = (await prisma.uoaAssuranceCredential.create({ data: { id: randomUUID(), assuranceId: randomUUID(),
      subject: creatorSubject, organizationId: uoaIdentity.organizationId, teamId: uoaIdentity.teamId,
      tokenVersion: uoaIdentity.tokenVersion, ciphertext: 'fixture', iv: 'fixture', authTag: 'fixture',
      expiresAt: new Date(Date.now() + 60_000) } })).id
    await prisma.agentTrigger.update({ where: { id: workflow.id }, data: { config: { authorUserId: userId,
      authorizerOrigin: { ...origin, uoaIdentity: { ...uoaIdentity, assuranceCredentialId: randomUUID() } },
    } } })
    eligible = true
    await Promise.all([handleTriggerHealthAlert(deps, workflowPayload), handleTriggerHealthAlert(deps, workflowPayload)])
    assert.deepEqual(await prisma.userAlert.findMany({ where: { triggerId: workflow.id }, select: { userId: true } }), [{ userId }])
    eligible = false
    await handleTriggerHealthAlert(deps, workflowPayload)
    assert.equal(await prisma.userAlert.count({ where: { triggerId: workflow.id } }), 1)
  } finally {
    if (assuranceId) await prisma.uoaAssuranceCredential.deleteMany({ where: { id: assuranceId } })
    if (creatorAssuranceId) await prisma.uoaAssuranceCredential.deleteMany({ where: { id: creatorAssuranceId } })
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, creatorId] } } })
    await prisma.$disconnect()
  }
})
