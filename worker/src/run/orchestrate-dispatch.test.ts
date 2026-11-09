import assert from 'node:assert/strict'
import test from 'node:test'
import { createRunAuthorityFixture } from './run-authority.fixture.js'

import { executeOrchestrateDecideJob, type OrchestrateDecideDeps } from './orchestrate.js'

const ORGANIZATION_ID = '00000000-0000-4000-8000-0000000001b1'
const DM_ID = '00000000-0000-4000-8000-0000000001b2'
const THREAD_ID = '00000000-0000-4000-8000-0000000001b3'
const TRIGGER_ID = '00000000-0000-4000-8000-0000000001b4'
const PERSON_ID = '00000000-0000-4000-8000-0000000001b5'
const AGENT_ID = '00000000-0000-4000-8000-0000000001b6'

/**
 * A person alone with one agent and no Jev: the turn is that agent's to answer
 * structurally, so the decide job goes straight to the run write — and the run
 * row it creates carries the two decide instants `run.stages` times.
 */
const oneOnOneRoom = () => {
  const runs: Array<Record<string, unknown>> = []
  const authority = createRunAuthorityFixture(ORGANIZATION_ID)
  const tx = {
    $queryRaw: async (...args: unknown[]) => authority.query(...args) ?? [{ default_run_credit_cap: null }],
    $executeRaw: async (...args: unknown[]) => authority.execute(...args) ?? 1,
    run: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        runs.push(data)
        authority.register('00000000-0000-4000-8000-0000000001d1', { agentId: AGENT_ID, threadId: THREAD_ID, channelId: DM_ID,
          principalUserId: null, replyPlacement: null })
        return { agentId: AGENT_ID, id: '00000000-0000-4000-8000-0000000001d1', status: 'pending', threadId: THREAD_ID }
      },
    },
    runThreadPendingMessage: { findFirst: async () => null, create: async () => ({}) },
    task: { create: async () => ({ id: '00000000-0000-4000-8000-0000000001d2' }) },
  }
  const deps = {
    modelClient: { chat: async () => '{"action":"none"}' },
    prisma: {
      budget: { findMany: async () => [] },
      channel: {
        findUnique: async () => ({
          _count: { members: 1 }, archivedAt: null, decisionPolicy: null, decisionPolicyAuthorizer: null,
          deletedAt: null, organizationId: ORGANIZATION_ID, systemChannelType: null, type: 'dm',
          visibility: 'private',
        }),
      },
      message: {
        findUnique: async () => ({
          basisScopes: [], channelDecision: null, createdAt: new Date(), id: TRIGGER_ID, role: 'user',
          rootMessageId: null, thread: { agentId: null, startedByUserId: null }, threadId: THREAD_ID,
          userId: PERSON_ID,
        }),
      },
      agentCard: { findUnique: async () => null },
      outboxItem: { findFirst: async () => null },
      $transaction: async (work: (client: unknown) => Promise<unknown>) => work(tx),
    },
    realtimeTransport: { publishSse: async () => undefined, publishWs: async () => undefined },
  } as unknown as OrchestrateDecideDeps
  const payload = {
    actorContext: {
      actionContext: { requestId: 'decide-stamps' },
      actor: { actorId: PERSON_ID, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: ORGANIZATION_ID },
    },
    channelAgents: [{ id: AGENT_ID, name: 'Ledger Clerk', role: 'assistant', systemPrompt: 'Keeps the books.' }],
    channelId: DM_ID,
    content: 'ahoj, odpověz jednou krátkou větou',
    messageId: TRIGGER_ID,
    role: 'user',
    threadId: THREAD_ID,
  } as never
  return { deps, payload, runs }
}

test('the run a decision creates carries when its decide job was claimed and when it was decided', async () => {
  const room = oneOnOneRoom()
  const before = Date.now()
  await executeOrchestrateDecideJob(room.deps, room.payload)
  const after = Date.now()
  assert.equal(room.runs.length, 1)
  const { decideClaimedAt, decidedAt } = room.runs[0] as { decideClaimedAt: unknown; decidedAt: unknown }
  assert.ok(decideClaimedAt instanceof Date, 'the decide claim instant reaches the run row')
  assert.ok(decidedAt instanceof Date, 'the decision instant reaches the run row')
  assert.ok(before <= decideClaimedAt.getTime())
  assert.ok(decideClaimedAt.getTime() <= decidedAt.getTime())
  assert.ok(decidedAt.getTime() <= after)
})
