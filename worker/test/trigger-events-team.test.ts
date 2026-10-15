import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, workflowInstallationInTeamWhere } from '@nessie/db'
import type { TriggerEventDispatchJobPayload } from '@nessie/schemas'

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
    targetChannel: { is: { organizationId, ...channelInTeamWhere(teamId) } },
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
