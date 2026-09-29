import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { claimCommsEndpointHealth } from '@nessie/team-admin'
import {
  COMMS_ATTENTION_ALERT_TOPIC,
  CommsAttentionAlertJobPayloadSchema,
  type CommsAttentionAlertJobPayload,
} from '@nessie/schemas'

import { writeCommsAttentionAlerts } from '../../src/control/comms-attention-alerts.js'
import { withWorkerMetaChannel, type WorkerMetaFixture } from './comms-meta-fixture.js'

/*
 * docs/plans/2026-09-28-comms/meta-channel-agents.md §7: a Clients channel
 * that needs reconnecting tells its managers; an agent that asks for help, or
 * automatic replies that pause, tell the channel's monitor, else its
 * managers. Once per transition, and never once the cause has passed.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type People = {
  /** Manager of the Facebook channel only. */
  zoe: string
  /** Manager of the Instagram channel only. */
  wang: string
  /** Responder on the Facebook channel. */
  oleg: string
  /** Manager of the Facebook channel whose membership was deactivated. */
  former: string
  /** Holds a Facebook manager grant but is no member of the organisation. */
  stranger: string
}

const withPeople = async (
  fixture: WorkerMetaFixture,
  run: (people: People) => Promise<void>,
): Promise<void> => {
  const { prisma, organizationId, memberId, facebookEndpointId, instagramEndpointId } = fixture
  const person = async (displayName: string) => (await prisma.user.create({
    data: { displayName, email: `clients-attention-${randomUUID()}@example.test` },
  })).id
  const people: People = {
    zoe: await person('Zoë Nováková'),
    wang: await person('王芳'),
    oleg: await person('Олег Петренко'),
    former: await person('Łukasz Żółć'),
    stranger: await person('Søren Ærø'),
  }
  try {
    await prisma.organizationMember.createMany({ data: [
      { organizationId, userId: people.zoe, role: 'member' },
      { organizationId, userId: people.wang, role: 'member' },
      { organizationId, userId: people.oleg, role: 'member' },
      { organizationId, userId: people.former, role: 'admin', deactivatedAt: new Date() },
    ] })
    const grant = (endpointId: string, userId: string, role: 'manager' | 'responder') =>
      ({ endpointId, userId, role, grantedByUserId: memberId })
    await prisma.commsEndpointGrant.createMany({ data: [
      grant(facebookEndpointId, people.zoe, 'manager'),
      grant(instagramEndpointId, people.wang, 'manager'),
      grant(facebookEndpointId, people.oleg, 'responder'),
      grant(facebookEndpointId, people.former, 'manager'),
      grant(facebookEndpointId, people.stranger, 'manager'),
    ] })
    await run(people)
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: Object.values(people) } } })
  }
}

const rowsFor = (prisma: PrismaClient, organizationId: string) => prisma.userAlert.findMany({
  where: { organizationId, kind: 'clients_attention' },
  orderBy: [{ eventKey: 'asc' }, { userId: 'asc' }],
})

/** The jobs a health claim queued, as the worker would receive them. */
const queuedReconnectJobs = async (
  prisma: PrismaClient,
  endpointIds: string[],
): Promise<CommsAttentionAlertJobPayload[]> => {
  const jobs = await prisma.queueJob.findMany({
    where: {
      topic: COMMS_ATTENTION_ALERT_TOPIC,
      OR: endpointIds.map((id) => ({ idempotencyKey: { startsWith: `clients-attention:endpoint:${id}:` } })),
    },
  })
  const revision = (payload: CommsAttentionAlertJobPayload) =>
    payload.reason === 'channel_needs_reconnecting' ? payload.healthRevision : payload.revision
  return jobs
    .map((job) => CommsAttentionAlertJobPayloadSchema.parse(job.payload))
    .sort((left, right) => revision(left) - revision(right))
}

const needsReconnecting = (prisma: PrismaClient, endpointId: string) =>
  claimCommsEndpointHealth(prisma, { endpointId, next: 'provider_needs_reauthorization' })

runDatabaseTest('a channel that needs reconnecting tells each endpoint\'s own managers, once', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const { prisma, organizationId, memberId, facebookEndpointId, instagramEndpointId } = fixture
    await withPeople(fixture, async (people) => {
      // One refusal seen through the Facebook endpoint moves both channels of
      // the Page and queues one job per endpoint.
      const revision = await needsReconnecting(prisma, facebookEndpointId)
      assert.equal(revision, 1)
      const jobs = await queuedReconnectJobs(prisma, [facebookEndpointId, instagramEndpointId])
      assert.equal(jobs.length, 2)

      // The two jobs arrive together.
      const results = await Promise.all(jobs.map((job) => writeCommsAttentionAlerts(prisma, job)))
      assert.deepEqual(results.map((result) => result?.written).sort(), [2, 2])

      const rows = await rowsFor(prisma, organizationId)
      const byEndpoint = (endpointId: string) => rows
        .filter((row) => row.commsEndpointId === endpointId)
        .map((row) => row.userId)
        .sort()
      // Managers who are active members — not the responder, not the
      // deactivated manager, not a grant holder outside the organisation.
      assert.deepEqual(byEndpoint(facebookEndpointId), [memberId, people.zoe].sort())
      assert.deepEqual(byEndpoint(instagramEndpointId), [memberId, people.wang].sort())
      for (const row of rows) {
        assert.equal(row.eventKey, `clients-attention:endpoint:${row.commsEndpointId}:1`)
        assert.equal(row.commsConversationId, null)
        assert.equal(row.actorAgentId, null)
        assert.deepEqual(row.metadata, { reason: 'channel_needs_reconnecting' })
      }

      // A retried job writes nothing.
      const retried = await Promise.all(jobs.map((job) => writeCommsAttentionAlerts(prisma, job)))
      assert.deepEqual(retried.map((result) => result?.written), [0, 0])
      assert.equal((await rowsFor(prisma, organizationId)).length, 4)
    })
  })
})

runDatabaseTest('a reconnect alert whose cause has passed writes nothing', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const { prisma, organizationId, facebookEndpointId, instagramEndpointId } = fixture
    await needsReconnecting(prisma, facebookEndpointId)
    const [facebookJob] = await queuedReconnectJobs(prisma, [facebookEndpointId])
    const [instagramJob] = await queuedReconnectJobs(prisma, [instagramEndpointId])
    assert.ok(facebookJob && instagramJob)

    // Reconnected before the job ran.
    await claimCommsEndpointHealth(prisma, { endpointId: facebookEndpointId, next: 'healthy' })
    assert.equal(await writeCommsAttentionAlerts(prisma, facebookJob), null)

    // Broken again: a later transition, with a job of its own. The first job
    // is for a transition that is over.
    assert.equal(await needsReconnecting(prisma, facebookEndpointId), 3)
    assert.equal(await writeCommsAttentionAlerts(prisma, facebookJob), null)
    const latest = (await queuedReconnectJobs(prisma, [facebookEndpointId])).at(-1)
    assert.ok(latest)
    assert.deepEqual(latest, { reason: 'channel_needs_reconnecting', endpointId: facebookEndpointId, healthRevision: 3 })
    assert.equal((await writeCommsAttentionAlerts(prisma, latest))?.written, 1)

    // A disconnected channel needs no reconnecting.
    await prisma.commsEndpoint.update({ where: { id: instagramEndpointId }, data: { status: 'disconnected' } })
    assert.equal(await writeCommsAttentionAlerts(prisma, instagramJob), null)

    const rows = await rowsFor(prisma, organizationId)
    assert.deepEqual(rows.map((row) => row.eventKey), [`clients-attention:endpoint:${facebookEndpointId}:3`])
  })
})

runDatabaseTest('a job for a channel or conversation that no longer exists is acknowledged', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const { prisma, organizationId, instagramEndpointId } = fixture
    await needsReconnecting(prisma, instagramEndpointId)
    const [job] = await queuedReconnectJobs(prisma, [instagramEndpointId])
    await prisma.commsEndpoint.delete({ where: { id: instagramEndpointId } })
    assert.equal(await writeCommsAttentionAlerts(prisma, job!), null)
    assert.equal(await writeCommsAttentionAlerts(prisma, {
      reason: 'agent_needs_help', conversationId: randomUUID(), revision: 4, agentId: randomUUID(),
    }), null)
    assert.equal((await rowsFor(prisma, organizationId)).length, 0)
  })
})

/** A Facebook conversation with one stream, paused the way `pause` says. */
const pausedConversation = async (
  fixture: WorkerMetaFixture,
  pause: { reason: string | null; assignedUserId?: string | null; revision?: number },
) => {
  const { prisma, organizationId, facebookEndpointId } = fixture
  const stream = await prisma.commsStream.create({ data: {
    endpointId: facebookEndpointId,
    externalStreamId: `psid-${randomUUID()}`,
    customerAddress: `psid-${randomUUID()}`,
    customerDisplayName: 'Jiří Dvořák',
  } })
  return prisma.commsConversation.create({ data: {
    organizationId,
    topic: 'Objednávka č. 1182 — kde je?',
    revision: pause.revision ?? 5,
    assignedUserId: pause.assignedUserId ?? null,
    automationPausedAt: pause.reason ? new Date() : null,
    automationPausedReason: pause.reason,
    automationPausedDetail: pause.reason === 'agent' ? 'Zákazník chce vrátit peníze za objednávku 1182' : null,
    streams: { create: { streamId: stream.id } },
  } })
}

runDatabaseTest('an agent asking for help tells the monitor, else the managers', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const { prisma, organizationId, memberId, facebookEndpointId } = fixture
    await withPeople(fixture, async (people) => {
      const agent = await prisma.agent.create({ data: { organizationId, name: 'Jūno' } })
      const conversation = await pausedConversation(fixture, { reason: 'agent' })
      const job = (revision: number): CommsAttentionAlertJobPayload => ({
        reason: 'agent_needs_help', conversationId: conversation.id, revision, agentId: agent.id,
      })

      // The fixture's monitor holds a manager grant and is an active member.
      assert.equal((await writeCommsAttentionAlerts(prisma, job(5)))?.written, 1)
      const [row] = await rowsFor(prisma, organizationId)
      assert.equal(row?.userId, memberId)
      assert.equal(row?.eventKey, `clients-attention:conversation:${conversation.id}:5`)
      assert.equal(row?.commsEndpointId, facebookEndpointId)
      assert.equal(row?.commsConversationId, conversation.id)
      assert.equal(row?.actorAgentId, agent.id)
      assert.deepEqual(row?.metadata, { reason: 'agent_needs_help' })

      // A retried job writes nothing.
      assert.equal((await writeCommsAttentionAlerts(prisma, job(5)))?.written, 0)

      // A monitor with any grant still qualifies — a responder watches too.
      await prisma.commsEndpoint.update({ where: { id: facebookEndpointId }, data: { monitorUserId: people.oleg } })
      assert.deepEqual((await writeCommsAttentionAlerts(prisma, job(6)))?.cause.recipientUserIds, [people.oleg])

      // A monitor whose grant is gone falls back to every live manager.
      await prisma.commsEndpointGrant.deleteMany({ where: { endpointId: facebookEndpointId, userId: people.oleg } })
      assert.deepEqual(
        (await writeCommsAttentionAlerts(prisma, job(7)))?.cause.recipientUserIds,
        [memberId, people.zoe].sort(),
      )

      // So does a monitor who is no longer an active member.
      await prisma.commsEndpoint.update({ where: { id: facebookEndpointId }, data: { monitorUserId: people.former } })
      assert.deepEqual(
        (await writeCommsAttentionAlerts(prisma, job(8)))?.cause.recipientUserIds,
        [memberId, people.zoe].sort(),
      )

      // An agent deleted before the job ran leaves the row without an actor.
      await prisma.agent.delete({ where: { id: agent.id } })
      const orphan = await writeCommsAttentionAlerts(prisma, job(9))
      assert.equal(orphan?.cause.agentId, null)
      assert.equal(orphan?.written, 2)
    })
  })
})

runDatabaseTest('paused automatic replies tell the monitor for a limit, and never for authority', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const { prisma, organizationId, memberId } = fixture
    const limit = await pausedConversation(fixture, { reason: 'limit' })
    const written = await writeCommsAttentionAlerts(prisma, {
      reason: 'auto_replies_paused', conversationId: limit.id, revision: 5, agentId: null,
    })
    assert.deepEqual(written?.cause.recipientUserIds, [memberId])
    assert.equal(written?.written, 1)
    // Lost authority stops the trigger instead — its health alert, to the
    // channel's managers — so a conversation an older build paused for it
    // alerts nobody here.
    const authority = await pausedConversation(fixture, { reason: 'authority' })
    assert.equal(await writeCommsAttentionAlerts(prisma, {
      reason: 'auto_replies_paused', conversationId: authority.id, revision: 5, agentId: null,
    }), null)
    const rows = await rowsFor(prisma, organizationId)
    assert.equal(rows.length, 1)
    assert.deepEqual(rows[0]?.metadata, { reason: 'auto_replies_paused' })
    assert.equal(rows[0]?.actorAgentId, null)
  })
})

runDatabaseTest('a conversation alert whose cause has passed writes nothing', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const { prisma, organizationId, memberId } = fixture
    const help = (conversationId: string): CommsAttentionAlertJobPayload => ({
      reason: 'agent_needs_help', conversationId, revision: 5, agentId: null,
    })

    // Somebody took it over.
    const claimed = await pausedConversation(fixture, { reason: 'agent', assignedUserId: memberId })
    assert.equal(await writeCommsAttentionAlerts(prisma, help(claimed.id)), null)

    // Somebody resumed automatic replies.
    const resumed = await pausedConversation(fixture, { reason: null })
    assert.equal(await writeCommsAttentionAlerts(prisma, help(resumed.id)), null)

    // It is paused, but not for the reason the job names.
    const byPerson = await pausedConversation(fixture, { reason: 'person' })
    assert.equal(await writeCommsAttentionAlerts(prisma, help(byPerson.id)), null)
    const byLimit = await pausedConversation(fixture, { reason: 'limit' })
    assert.equal(await writeCommsAttentionAlerts(prisma, help(byLimit.id)), null)
    const byAgent = await pausedConversation(fixture, { reason: 'agent' })
    assert.equal(await writeCommsAttentionAlerts(prisma, {
      reason: 'auto_replies_paused', conversationId: byAgent.id, revision: 5, agentId: null,
    }), null)

    // Deleted before the job ran.
    const deleted = await pausedConversation(fixture, { reason: 'agent' })
    await prisma.commsConversation.delete({ where: { id: deleted.id } })
    assert.equal(await writeCommsAttentionAlerts(prisma, help(deleted.id)), null)

    assert.equal((await rowsFor(prisma, organizationId)).length, 0)
  })
})
