import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import type { RunContext } from './execute/types.js'

/** In-memory write boundary: no inference, private reads or global polling. */
export const temporaryWorkerFixture = () => {
  const organizationId = randomUUID()
  const agentId = randomUUID()
  const runId: string = randomUUID()
  const ownerUserId = randomUUID()
  const parent = {
    id: agentId, name: 'Librarian', effort: 'low', model: 'economical', provider: 'openai',
    modelSubscriptionId: null as string | null, localInferenceBindingId: null as string | null,
    parentAgentId: null, ownerUserId, organizationId, teamId: randomUUID(), projectId: randomUUID(),
    toolPolicy: null as unknown, systemPrompt: 'Investigate carefully', speakingStyle: null,
    runLimits: { maxTokens: 80_000 }, visibility: 'private',
  }
  const parentRun = {
    modelSubscriptionId: null as string | null,
    id: runId, agentId, delegationRootRunId: null as string | null, delegationDepth: 0,
    delegationInvocationId: null, cancelRequestedAt: null, status: 'running', createdAt: new Date(), agent: parent,
  }
  const children: Array<Record<string, unknown>> = []
  const assignments: Array<Record<string, unknown>> = []
  const prisma = {
    $executeRaw: async () => 1,
    $queryRaw: async () => [{ cost: 0, tokens: 0 }],
    agent: {
      findUniqueOrThrow: async () => parent,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const child = { ...data, id: randomUUID() }
        children.push(child)
        return child
      },
    },
    run: {
      findUnique: async () => parentRun,
      findUniqueOrThrow: async () => parentRun,
      update: async ({ data }: { data: Partial<typeof parentRun> }) => Object.assign(parentRun, data),
    },
    agentDelegation: {
      findUnique: async ({ where }: { where: { correlationKey: string } }) =>
        assignments.find((item) => item['correlationKey'] === where.correlationKey) ?? null,
      findFirst: async () => assignments[0] ?? null,
      findMany: async () => assignments,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const record = { ...data, id: randomUUID() }
        assignments.push(record)
        return record
      },
    },
    toolRegistryEntry: { findMany: async () => [] },
    toolCall: { count: async () => 0 },
    $transaction: async <T>(work: (tx: PrismaClient) => Promise<T>): Promise<T> =>
      work(prisma as unknown as PrismaClient),
  }
  const consumedSources = createConsumedSourceSink()
  const context = {
    agentId, agentKind: 'shared',
    actorContext: {
      actor: { actorId: ownerUserId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId }, actionContext: { requestId: randomUUID(), effectiveUserId: ownerUserId },
    },
    channel: {
      id: randomUUID(), organizationId, owningTeamId: parent.teamId, projectId: parent.projectId, teamId: parent.teamId,
    }, consumedSources,
    prisma: prisma as unknown as PrismaClient,
    run: { id: runId, messageId: randomUUID(), threadId: randomUUID() },
    toolCallId: 'worker-call',
    runContext: { run: parentRun, workerModelSnapshot: { version: 1, lane: 'cloud',
      provider: 'openai', model: 'economical', effort: 'low', contextStrategy: 'standard',
      contextPolicyRevision: null } } as unknown as RunContext,
  } as BuiltinToolRuntimeContext
  return { assignments, children, consumedSources, context, parent, parentRun, prisma }
}
