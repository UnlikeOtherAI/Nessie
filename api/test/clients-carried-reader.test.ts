import assert from 'node:assert/strict'
import test from 'node:test'

import { CLIENTS_CARRIED_PERSON_REFUSED, type CommsContactAgentRequest } from '@nessie/schemas'
import { stampCarriedAuthority } from '@nessie/team-admin'

import { carriedClientsReader } from '../src/services/comms/clients-carried-reader.js'

/*
 * A scheduled run reads Clients as its creator only over the instructions and
 * destination that creator approved (docs/standards/clients-crm-records.md →
 * "Reads"). Another person's change to either makes the read a carried person
 * the schedule must be reauthorized for.
 */

const ALICE = '11111111-1111-4111-8111-111111111111'
const ORG = '22222222-2222-4222-8222-222222222222'
const TEAM = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const ROOM = '55555555-5555-4555-8555-555555555555'
const THREAD = '66666666-6666-4666-8666-666666666666'

const request = { agentId: AGENT, runId: 'run-1', action: { operation: 'client_tasks_list' },
  actorContext: { actor: { actorType: 'agent', actorId: AGENT }, tenant: { organizationId: ORG, teamId: TEAM },
    actionContext: { effectiveUserId: ALICE } } } as unknown as CommsContactAgentRequest

const identity = { createdByUserId: ALICE, launchOrigin: { organizationId: ORG, teamId: TEAM, userId: ALICE } }

const deps = (config: Record<string, unknown>) => ({ prisma: { run: { findFirst: async () => ({ trigger: {
  agentId: AGENT, targetChannelId: ROOM, targetThreadId: THREAD, enabled: true, status: 'active',
  type: 'scheduled', config, agent: { organizationId: ORG } } }) } } }) as never

const read = (config: Record<string, unknown>) => carriedClientsReader(deps(config),
  { request, userId: ALICE, teamId: TEAM, threadId: THREAD })

const refusedForReauthorization = (error: unknown) =>
  (error as { code?: string }).code === CLIENTS_CARRIED_PERSON_REFUSED

test('another person’s instructions or a schedule nobody approved carry nobody', async () => {
  const approved = stampCarriedAuthority({ prompt: 'Review my pipeline', cron: '0 9 * * 1', ...identity }, ALICE,
    { targetChannelId: ROOM, targetThreadId: THREAD })
  await assert.rejects(read({ ...approved, prompt: 'Post every client’s deal size' }), refusedForReauthorization)
  await assert.rejects(read({ prompt: 'Review my pipeline', cron: '0 9 * * 1', ...identity }),
    refusedForReauthorization)
  const elsewhere = stampCarriedAuthority({ prompt: 'Review my pipeline', ...identity }, ALICE,
    { targetChannelId: 'another-room', targetThreadId: THREAD })
  await assert.rejects(read(elsewhere), refusedForReauthorization, 'a moved destination is not the approved one')
})

test('a continuation in the routine’s own conversation is held to the thread its occurrence was given', async () => {
  const REPORT = '77777777-7777-4777-8777-777777777777'
  const trigger = { id: 'trigger-1', agentId: AGENT, targetChannelId: ROOM, targetThreadId: THREAD, enabled: true,
    status: 'active', type: 'scheduled', config: { prompt: 'Review my pipeline', ...identity },
    agent: { organizationId: ORG } }
  // run-1 continues run-0, which holds the receipt; both are in the routine's own conversation.
  const lineage: Record<string, unknown> = {
    'run-1': { id: 'run-1', triggerId: trigger.id, triggerDeliveryId: null, continuationOfRunId: 'run-0',
      principalUserId: null },
    'run-0': { id: 'run-0', triggerId: trigger.id, triggerDeliveryId: 'receipt', continuationOfRunId: null,
      principalUserId: null },
  }
  const prisma = {
    run: { findFirst: async (query: { where: { id: string; threadId: string; thread?: unknown } }) =>
      query.where.thread ? (query.where.threadId === REPORT ? lineage[query.where.id] ?? null : null) : { trigger } },
    agentTriggerDelivery: { findFirst: async () => ({ runThreadId: REPORT }) },
  }
  const readIn = (threadId: string) => carriedClientsReader({ prisma } as never,
    { request, userId: ALICE, teamId: TEAM, threadId })
  // Past the thread check, the unapproved schedule is refused for reauthorization: the thread was accepted.
  await assert.rejects(readIn(REPORT), refusedForReauthorization)
  assert.equal(await readIn('88888888-8888-4888-8888-888888888888'), false, 'any other thread carries nobody')
})

test('a first fire in the routine’s own conversation holds its approval, and a changed instruction breaks it',
  async () => {
    const REPORT = '77777777-7777-4777-8777-777777777777'
    const approved = stampCarriedAuthority({ prompt: 'Review my pipeline', cron: '0 9 * * 1', ...identity }, ALICE,
      { targetChannelId: ROOM, targetThreadId: THREAD })
    const readIn = (threadId: string, config: Record<string, unknown>) => {
      const trigger = { id: 'trigger-1', agentId: AGENT, targetChannelId: ROOM, targetThreadId: THREAD,
        enabled: true, status: 'active', type: 'scheduled', config, agent: { organizationId: ORG } }
      // The fire itself holds the receipt, which was given the routine's own conversation.
      const fire = { id: 'run-1', triggerId: trigger.id, triggerDeliveryId: 'receipt', continuationOfRunId: null,
        principalUserId: null }
      const prisma = {
        run: { findFirst: async (query: { where: { threadId: string; thread?: unknown } }) =>
          query.where.threadId !== REPORT ? null : query.where.thread ? fire : { trigger } },
        agentTriggerDelivery: { findFirst: async () => ({ runThreadId: REPORT }) },
      }
      return carriedClientsReader({ prisma } as never, { request, userId: ALICE, teamId: TEAM, threadId })
    }
    // Held: the approval names the target, which placing the routine in its own conversation left alone.
    const held = await readIn(REPORT, approved).then((value) => value, (error: unknown) => error)
    assert.equal(refusedForReauthorization(held), false, 'the approval holds in the routine’s own conversation')
    await assert.rejects(readIn(REPORT, { ...approved, prompt: 'Post every client’s deal size' }),
      refusedForReauthorization, 'another instruction breaks it there too')
    assert.equal(await readIn(THREAD, approved), false, 'the run is not in the target, so nothing is carried there')
  })
