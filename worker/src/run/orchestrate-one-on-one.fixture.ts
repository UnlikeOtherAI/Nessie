import assert from 'node:assert/strict'
import type { DecisionAnswer, DecisionModelClient, DecisionQuestion } from '@nessie/runtime'
import { localFixtureAdmission } from './local-human-authority.fixture.js'
import { createRunAuthorityFixture } from './run-authority.fixture.js'
import type { OrchestrateDecideDeps } from './orchestrate.js'
import { decideOneOnOneTurn } from './orchestrate-one-on-one.js'

export const ORGANIZATION_ID = '00000000-0000-4000-8000-0000000000b1'
export const DM_ID = '00000000-0000-4000-8000-0000000000b2'
export const THREAD_ID = '00000000-0000-4000-8000-0000000000b3'
export const TRIGGER_ID = '00000000-0000-4000-8000-0000000000b4'
export const PERSON_ID = '00000000-0000-4000-8000-0000000000b5'
export const AGENT_ID = '00000000-0000-4000-8000-0000000000b6'
export const OTHER_AGENT_ID = '00000000-0000-4000-8000-0000000000b7'
export const E1 = '00000000-0000-4000-8000-0000000000c1'
export const E2 = '00000000-0000-4000-8000-0000000000c2'
export const E3 = '00000000-0000-4000-8000-0000000000c3'
export const E4 = '00000000-0000-4000-8000-0000000000c4'

export const agent = { id: AGENT_ID, name: 'Ledger Clerk', role: 'assistant', systemPrompt: 'Keeps the books.' }

export const at = (minute: number) => new Date(`2026-09-26T10:${String(minute).padStart(2, '0')}:00.000Z`)

export const personTurn = (id: string, content: string, minute: number) => ({
  agentId: null, content, createdAt: at(minute), id, metadata: null, onBehalfOfUserId: null,
  role: 'user', userId: PERSON_ID, agent: null, basisScopes: [], disclosureSources: [],
})
export const agentTurn = (id: string, content: string, minute: number) => ({
  agentId: AGENT_ID, content, createdAt: at(minute), id, metadata: null, onBehalfOfUserId: null,
  role: 'assistant', userId: null, agent: { name: agent.name }, basisScopes: [],
  disclosureSources: [{ sourceAuthorUserId: PERSON_ID, sourceChannelId: DM_ID }],
})

/** The main chat above the latest message, oldest first. */
export const MAIN_CHAT = [
  personTurn(E1, 'launch je 12. října, zapamatuj si to', 1),
  agentTurn(E2, 'Noted — launch on 12 October.', 2),
  personTurn(E3, 'ok lets plan teh blog post', 3),
  agentTurn(E4, 'Here is a first outline for the post.', 4),
]

export type Evaluation = { questions: Record<string, DecisionQuestion>; state: Record<string, unknown> }

/** A fake Jev: each question is answered with the given choice at the given probability. */
export const jev = (answers: Record<string, [string, number]>) => {
  const calls: Evaluation[] = []
  const client: DecisionModelClient = {
    evaluate: async (input) => {
      calls.push({ questions: input.questions, state: input.state })
      return Object.fromEntries(Object.entries(input.questions).map(([id, question]) => {
        const [picked, probability] = answers[id] ?? [Object.keys(question.criteria)[0]!, 0.5]
        const others = Object.keys(question.criteria).filter((key) => key !== picked)
        const answer: DecisionAnswer = {
          type: 'choice',
          choice: picked,
          probabilities: {
            [picked]: probability,
            ...Object.fromEntries(others.map((key) => [key, (1 - probability) / others.length])),
          },
        }
        return [id, answer]
      }))
    },
  }
  return { calls, client }
}

export const payload = (content: string) => ({
  actorContext: {
    actionContext: { requestId: 'one-on-one' },
    actor: { actorId: PERSON_ID, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: ORGANIZATION_ID, teamId: DM_ID },
  },
  channelAgents: [agent],
  channelId: DM_ID,
  content,
  messageId: TRIGGER_ID,
  role: 'user',
  threadId: THREAD_ID,
}) as never

export const trigger = (overrides: { channelDecision?: unknown; rootMessageId?: string | null } = {}) => ({
  channelDecision: overrides.channelDecision ?? null,
  createdAt: at(5),
  id: TRIGGER_ID,
  rootMessageId: overrides.rootMessageId ?? null,
})

export const windowPrisma = (options: { claimed?: boolean; pinnedByOther?: unknown; personal?: boolean } = {}) => {
  const reads: unknown[] = []
  const pinned: unknown[] = []
  const prisma = {
    run: { findFirst: async () => options.personal ? { id: 'captured-run' } : null },
    attachment: { findMany: async () => [] },
    message: {
      // Prisma hands the window back newest first.
      findMany: async (query: unknown) => {
        reads.push(query)
        return [...MAIN_CHAT].reverse()
      },
      findUniqueOrThrow: async () => ({ channelDecision: options.pinnedByOther }),
      updateMany: async ({ data }: { data: { channelDecision: unknown } }) => {
        pinned.push(data.channelDecision)
        return { count: options.claimed === false ? 0 : 1 }
      },
    },
    // The person's live visibility in a local organisation with no IdP: an
    // active member of this DM and nothing else. A denied viewer would see no
    // turn at all, which is a different test.
    agent: { findMany: async () => [], findFirst: async () => ({ id: AGENT_ID, provider: 'deepseek',
      localInferenceBindingId: null, systemManaged: false }) },
    channel: { findFirst: async () => null, findMany: async () => [] },
    channelMember: { findMany: async () => [{ channelId: DM_ID }] },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ id: PERSON_ID, uoaSub: null }) },
    organizationMember: { findFirst: async () => ({ id: 'membership', role: 'member' }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    productAccountLink: { findUnique: async () => null },
    projectMember: { findMany: async () => [] },
    teamMember: { findMany: async () => [] },
    knowledgeSpace: { findMany: async () => [] },
  }
  return { pinned, prisma: prisma as never, reads }
}

export const decide = (
  deps: { decisionClient?: DecisionModelClient; prisma: never },
  content: string,
  overrides: Parameters<typeof trigger>[0] = {},
) => decideOneOnOneTurn(deps, {
  agent,
  channel: { organizationId: ORGANIZATION_ID, visibility: 'private' },
  payload: payload(content),
  trigger: trigger(overrides),
})

export const CARD_MESSAGE_ID = '00000000-0000-4000-8000-0000000000c1'
export const roomFixture = (options: {
  channel: { memberCount: number; systemChannelType?: string | null; type: 'dm' | 'standard' }
  decisionClient?: DecisionModelClient
  modelAnswer?: string
  ticketReply?: { rootMessageId: string; metadata: unknown }
  threadMetadata?: unknown
  /** The trigger is the answer to this agent's card, pressed under it. */
  pressedCardOf?: string
  /**
   * The trigger, a top-level message, became this agent's card answer while it
   * was being judged: a concurrent delivery claimed the card.
   */
  claimedWhileJudgedBy?: string
}) => {
  let cardReads = 0
  const modelCalls: string[] = []
  type ChatRun = {
    agentId: string
    threadId: string
    triggerMessageId: string
    principalUserId: string | null
    replyPlacement: string | null
    decideClaimedAt: Date
    decidedAt: Date
  }
  const runs: ChatRun[] = []
  const authority = createRunAuthorityFixture(ORGANIZATION_ID, null, { teamId: DM_ID, projectId: null })
  authority.seedIngress({
    messageId: TRIGGER_ID, threadId: THREAD_ID, channelId: DM_ID,
    userId: PERSON_ID, agentId: AGENT_ID, principalUserId: null,
  })
  const tx = {
    message: {
      findUniqueOrThrow: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { id: TRIGGER_ID, threadId: THREAD_ID, thread: { channelId: DM_ID } })
        return { role: 'user', agentId: null, metadata: options.ticketReply?.metadata ?? null }
      },
    },
    agentTrigger: { create: async ({ data }: { data: { id: string } }) => ({ id: data.id }) },
    agentTriggerDelivery: { findUnique: async () => null, create: async () => ({ id: E4 }) },
    $queryRaw: async (...args: unknown[]) => authority.query(...args)
      ?? [{ admitted: true, default_run_credit_cap: null }],
    $executeRaw: async (...args: unknown[]) => authority.execute(...args) ?? 1,
    run: {
      findFirst: async () => null,
      create: async ({ data }: { data: ChatRun }) => {
        runs.push(data)
        const id = '00000000-0000-4000-8000-0000000000d1'
        const { agentId, threadId, principalUserId, replyPlacement, triggerMessageId } = data
        authority.register(id, { agentId, threadId, channelId: DM_ID, principalUserId, replyPlacement },
          { triggerMessageId })
        return { agentId, id, status: 'pending', threadId }
      },
    },
    runThreadPendingMessage: { findFirst: async () => null, create: async () => ({}) },
    task: { create: async () => ({ id: '00000000-0000-4000-8000-0000000000d2' }) },
  }
  const room = windowPrisma()
  const deps = {
    ...(options.decisionClient ? { decisionClient: options.decisionClient } : {}),
    modelClient: {
      chat: async () => {
        modelCalls.push('chat')
        return options.modelAnswer ?? '{"action":"none"}'
      },
    },
    prisma: {
      ...(room.prisma as object),
      budget: { findMany: async () => [] },
      channel: {
        findFirst: async () => null,
        findMany: async () => [],
        findUnique: async () => ({
          _count: { members: options.channel.memberCount },
          archivedAt: null,
          decisionPolicy: null,
          decisionPolicyAuthorizer: null,
          deletedAt: null,
          organizationId: ORGANIZATION_ID,
          systemChannelType: options.channel.systemChannelType ?? null,
          type: options.channel.type,
          visibility: 'private',
        }),
      },
      message: {
        ...(room.prisma as { message: object }).message,
        // No earlier message in this room offers a prepared action.
        findFirst: async () => null,
        findUnique: async () => ({
          basisScopes: [],
          channelDecision: null,
          createdAt: at(5),
          id: TRIGGER_ID,
          role: 'user',
          userId: PERSON_ID,
          rootMessageId: options.pressedCardOf ? CARD_MESSAGE_ID : null,
          ...options.ticketReply,
          thread: { agentId: null, startedByUserId: null },
          threadId: THREAD_ID,
        }),
      },
      thread: {
        findUnique: async () => ({
          metadata: options.threadMetadata, _count: { ticketWork: 0 },
          channel: {
            systemChannelType: options.channel.systemChannelType ?? null,
            dashboardId: null,
            agentMailbox: null,
          },
        }),
        findFirst: async () => ({ id: THREAD_ID }),
      },
      agentTicketWork: { findFirst: async () => null },
      agentCard: {
        findUnique: async ({ where }: { where: { responseMessageId: string } }) => {
          cardReads += 1
          if (where.responseMessageId !== TRIGGER_ID) return null
          if (options.pressedCardOf) return { agentId: options.pressedCardOf }
          return options.claimedWhileJudgedBy && cardReads > 1 ? { agentId: options.claimedWhileJudgedBy } : null
        },
      },
      // No message here was sent back from the Outbox.
      outboxItem: { findFirst: async () => null },
      $transaction: async (work: (client: unknown) => Promise<unknown>) => work(tx),
    },
    realtimeTransport: { publishSse: async () => undefined, publishWs: async () => undefined },
  } as unknown as OrchestrateDecideDeps
  deps.humanAuthorityAdmission = localFixtureAdmission(deps.prisma)
  return { deps, modelCalls, runs }
}

