import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, workflowInstallationInTeamWhere } from '@nessie/db'
import { TriggerEventDispatchJobPayloadSchema, type TriggerEventDispatchJobPayload } from '@nessie/schemas'

import { dispatchEventTriggers } from '../src/control/trigger-events.js'

/**
 * An event of one team wakes only that team's automation: the trigger match
 * is narrowed to rooms and workflow installations in the event's team, for
 * every event type (docs/standards/team-model.md).
 */
test('event triggers match only rooms and installations in the event’s team', async () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  let where: { OR: Array<Record<string, unknown>> } | undefined
  const prisma = {
    agentTrigger: {
      findMany: async (args: { where: { OR: Array<Record<string, unknown>> } }) => {
        where = args.where
        return []
      },
    },
  } as unknown as PrismaClient
  await dispatchEventTriggers(prisma, {
    actorContext: {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: randomUUID(), actorType: 'user', roles: ['member'] },
      tenant: { organizationId, teamId },
    },
    dedupeKey: null,
    eventType: 'deal.won',
    payload: {},
    source: 'test',
  } as unknown as TriggerEventDispatchJobPayload)
  assert.ok(where)
  assert.deepEqual(where.OR[0], {
    targetChannel: { is: { organizationId, ...channelInTeamWhere(teamId, null) } },
  })
  assert.deepEqual(where.OR[1], {
    workflowInstallation: { organizationId, ...workflowInstallationInTeamWhere(teamId) },
  })
})


test('ordinary events still enter workflow-only trigger admission without a mail route', async () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  let workflowAdmissions = 0
  const installation = { id: randomUUID(), organizationId, teamId, projectId: null, channelId: null,
    status: 'active', get active() { workflowAdmissions += 1; return false } }
  const prisma = { agentTrigger: { findMany: async () => [{ id: randomUUID(), type: 'event', agentId: null,
    agent: null, targetChannelId: null, targetThreadId: null,
    config: { events: ['deal.won'] }, workflowInstallation: installation }] } } as unknown as PrismaClient
  await dispatchEventTriggers(prisma, { actorContext: {
    actionContext: { requestId: randomUUID() }, actor: { actorId: randomUUID(), actorType: 'user' },
    tenant: { organizationId, teamId },
  }, dedupeKey: null, eventType: 'deal.won', payload: {}, source: 'test' } as TriggerEventDispatchJobPayload)
  assert.equal(workflowAdmissions, 1, 'ordinary workflow triggers retain their normal installation admission')
})

test('a terminal match leaves later matches eligible and an unkeyed queue job keeps its receipt key', async () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const channelId = randomUUID()
  const threadId = randomUUID()
  const brokenId = randomUUID()
  const workflowId = randomUUID()
  const jobId = randomUUID()
  const acceptedAt = '2026-12-03T10:30:00.000Z'
  const failures: Array<{ id: string; triggerId: string; dedupeKey: string; status: string }> = []
  const workflowReads: string[] = []
  const healthWrites: unknown[] = []
  let where: unknown
  const prisma = {
    agentTrigger: { findMany: async (args: { where: unknown }) => {
      where = args.where
      return [{
        id: brokenId, type: 'event', agentId: randomUUID(), targetChannelId: channelId, targetThreadId: threadId,
        agent: { agentKind: 'shared', organizationId, projectId: null, teamId },
        config: { events: ['deal.won'], createdByUserId: randomUUID() }, workflowInstallation: null,
      }, {
        id: workflowId, type: 'event', agentId: null, targetChannelId: null, targetThreadId: null, agent: null,
        config: { events: ['deal.won'] }, workflowInstallation: {
          id: randomUUID(), organizationId, teamId, projectId: null, channelId: null, status: 'active', active: true,
        },
      }]
    } },
    thread: { findUnique: async () => ({ channelId, channel: { organizationId, deletedAt: null } }) },
    agentBinding: { findFirst: async () => ({ id: randomUUID() }) },
    agentTriggerDelivery: {
      findFirst: async ({ where: filter }: { where: { triggerId: string; dedupeKey: string } }) => {
        if (filter.triggerId === brokenId) {
          return failures.find(row => row.triggerId === filter.triggerId && row.dedupeKey === filter.dedupeKey) ?? null
        }
        workflowReads.push(filter.dedupeKey)
        return { workflowRuns: [{ id: randomUUID() }] }
      },
      create: async ({ data }: { data: Omit<(typeof failures)[number], 'id'> }) => {
        const receipt = { ...data, id: randomUUID() }
        failures.push(receipt)
        return receipt
      },
    },
    $transaction: async (run: (tx: unknown) => Promise<void>) => run({
      agentTriggerDelivery: prisma.agentTriggerDelivery,
      $queryRaw: async (query: TemplateStringsArray | { values: unknown[]; sql: string }, id?: string) => {
        if ('sql' in query) {
          assert.match(query.sql, /UPDATE "agent_triggers"/)
          healthWrites.push(query.values.includes(brokenId))
          return []
        }
        assert.match(query.join('?'), /FOR NO KEY UPDATE/)
        assert.equal(id, brokenId)
        return [{ id }]
      },
    }),
  } as unknown as PrismaClient
  const input = TriggerEventDispatchJobPayloadSchema.parse({
    acceptedAt, actorContext: {
      actionContext: { requestId: randomUUID() }, actor: { actorId: randomUUID(), actorType: 'user' },
      tenant: { organizationId, teamId },
    }, eventType: 'deal.won', payload: {}, source: 'test',
  })

  await dispatchEventTriggers(prisma, input, {}, undefined, jobId)
  await dispatchEventTriggers(prisma, input, {}, undefined, jobId)

  assert.equal(failures.length, 1)
  assert.deepEqual(healthWrites, [true])
  assert.equal(failures[0]?.status, 'failed')
  assert.equal(failures[0]?.dedupeKey, `event-job:${brokenId}:${jobId}`)
  assert.deepEqual(workflowReads, Array(2).fill(`event-job:${workflowId}:${jobId}`))
  assert.deepEqual((where as { AND: unknown }).AND, [{ OR: [
    { visibilityChangedAt: null },
    { visibilityChangedAt: { lt: new Date(acceptedAt) } },
  ] }])
})
