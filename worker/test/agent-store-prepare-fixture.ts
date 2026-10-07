import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { AgentListingItemKind, AgentListingItemState, PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import type { LedgerAttribution, recordInferenceUsage } from '@nessie/runtime'
import type { AgentListingVersionStatus, InvocationRecord, MessageEmbedOrigin } from '@nessie/schemas'
import { AGENT_STORE_REWRITE_PROMPT, formatListingItemText, preparedTextDigest } from '@nessie/team-admin'

import type { AgentStorePrepareDeps } from '../src/control/agent-store-prepare.js'
import type { runInferenceGraph } from '../src/run/inference.js'

/**
 * Seeding and a scripted model for the Agent Store's prepare job. Every row is
 * the suite's own and every assertion is scoped to it: the database is shared
 * with every other suite (docs/standards/testing.md → "The shared database").
 */

export const dbTest = process.env.DATABASE_URL ? test : test.skip

export const MODEL_CONFIG = {
  apiKey: 'test', backends: [], baseUrl: 'https://provider.example/v1', maxTokens: 2048, modelName: 'deployment-default',
  provider: 'openai', temperature: 0.2,
} as unknown as ModelConfig

export const REVIEW_MODEL = { model: 'deepseek-v4-flash', provider: 'deepseek' }

export const UOA = { organizationId: 'uoa-org', subject: 'uoa-subject', teamId: 'uoa-team', tokenVersion: 1 }

export const SNAPSHOT_CONFIG = {
  apps: [{ catalogueKey: 'hubspot', name: 'HubSpot', toolIds: ['crm_search'] }],
  avatarBackgroundColor: null,
  effort: 'medium',
  grants: ['mailbox'],
  model: null,
  todosEnabled: false,
  tools: [{ id: 'kb_search', name: 'Knowledge search' }],
  voiceName: null,
  worksWithTeam: false,
}

export type SeededItem = {
  kind: AgentListingItemKind
  title?: string
  state: AgentListingItemState
  sourceText?: string | null
  preparedText?: string
  documentRole?: string
  memoryKind?: string
}

export type Seed = Awaited<ReturnType<typeof seedVersion>>

export const seedVersion = async (
  prisma: PrismaClient,
  input: { status?: AgentListingVersionStatus; items: SeededItem[]; listingText?: boolean },
) => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: `Store Publisher ${suffix.slice(0, 8)}`, email: `store-publisher-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `agent-store-prepare-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'owner', userId: user.id } })
  const anchor = await prisma.project.create({ data: { name: `Prepare anchor ${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `Prepare team ${suffix}`, projectId: anchor.id } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  const agent = await prisma.agent.create({
    data: { name: `Refund Desk ${suffix}`, organizationId: organization.id, teamId: team.id, visibility: 'team' },
  })
  const listing = await prisma.agentListing.create({
    data: {
      createdByUserId: user.id, name: 'Refund Desk', organizationId: organization.id, slug: `refund-desk-${suffix}`,
      sourceAgentId: agent.id, teamId: team.id,
    },
  })
  const version = await prisma.agentListingVersion.create({
    data: {
      audience: 'team', category: 'support', config: SNAPSHOT_CONFIG,
      counts: { checklists: 0, documents: 0, examples: 0, lessons: 0, procedures: 0, schedules: 0 },
      createdByUserId: user.id, description: 'Answers refund questions calmly.', listingId: listing.id,
      name: 'Refund Desk', number: 1, role: 'Support agent', status: input.status ?? 'preparing',
      summary: 'Refunds, calmly.',
    },
  })
  const listingText = formatListingItemText({
    description: 'Answers refund questions calmly.', name: 'Refund Desk', role: 'Support agent', summary: 'Refunds, calmly.',
  })
  const items = [
    ...(input.listingText === false ? [] : [{ kind: 'listing' as const, preparedText: listingText, state: 'checking' as const }]),
    ...input.items,
  ]
  const rows = []
  for (const [position, item] of items.entries()) {
    const preparedText = item.preparedText ?? ''
    rows.push(await prisma.agentListingItem.create({
      data: {
        documentRole: item.documentRole ?? (item.kind === 'document' ? 'procedure' : null),
        kind: item.kind,
        memoryKind: item.memoryKind ?? (item.kind === 'memory' ? 'procedure' : null),
        position,
        preparedDigest: preparedText === '' ? '' : preparedTextDigest(preparedText),
        preparedText,
        sourceText: item.sourceText ?? null,
        state: item.state,
        title: item.title ?? `${item.kind} ${position}`,
        versionId: version.id,
      },
    }))
  }
  const origin: MessageEmbedOrigin = { uoaIdentity: UOA, userId: user.id }
  return {
    agentId: agent.id, items: rows, organizationId: organization.id, origin, teamId: team.id, userId: user.id,
    versionId: version.id,
  }
}

export const removeSeed = async (prisma: PrismaClient, seed: Seed): Promise<void> => {
  await prisma.agentListing.deleteMany({ where: { organizationId: seed.organizationId } })
  await prisma.agent.deleteMany({ where: { organizationId: seed.organizationId } })
  await prisma.organization.deleteMany({ where: { id: seed.organizationId } })
  await prisma.user.deleteMany({ where: { id: seed.userId } })
}

export const payloadOf = (seed: Seed, withOrigin = true) => ({
  organizationId: seed.organizationId,
  teamId: seed.teamId,
  versionId: seed.versionId,
  ...(withOrigin ? { origin: seed.origin } : {}),
})

export type DataItem = { id: string; kind: string; text: string }
export type Phase = 'rewrite' | 'judge'
export type ModelCall = { phase: Phase; items: DataItem[]; agent?: unknown; input: Parameters<typeof runInferenceGraph>[1] }
export type Answer = string | Error | Promise<string | Error>

/**
 * The inference seam, scripted per call. It answers like the graph does — an
 * invocation per call, a stage failure carrying its invocation — so the job's
 * metering and failure handling are the production ones.
 */
export const scriptedModel = (respond: (call: ModelCall, index: number) => Answer) => {
  const calls: ModelCall[] = []
  const metered: Array<{ attribution: LedgerAttribution; invocations: InvocationRecord[] }> = []
  const logged: Array<Record<string, unknown>> = []
  const runInference = (async (_prisma, input) => {
    const system = String(input.baseMessages[0]?.content ?? '')
    const data = JSON.parse(String(input.baseMessages[1]?.content ?? '{}')) as { items: DataItem[]; agent?: unknown }
    const call: ModelCall = {
      ...(data.agent === undefined ? {} : { agent: data.agent }),
      input,
      items: data.items,
      phase: system === AGENT_STORE_REWRITE_PROMPT ? 'rewrite' : 'judge',
    }
    calls.push(call)
    const answer = await respond(call, calls.length)
    const invocation: InvocationRecord = {
      invocationId: randomUUID(), latencyMs: 1, model: REVIEW_MODEL.model, operationType: 'chat',
      provider: REVIEW_MODEL.provider, requestId: randomUUID(), usage: { inputTokens: 10, outputTokens: 5 },
    } as InvocationRecord
    if (answer instanceof Error) throw Object.assign(answer, { invocation })
    return {
      finalAnswer: answer, invocations: [invocation], requestId: invocation.requestId, status: 'completed',
      toolCalls: [], toolExecutionOwner: null,
    }
  }) as typeof runInferenceGraph
  const recordUsage = (async (_prisma, input) => {
    metered.push(input as { attribution: LedgerAttribution; invocations: InvocationRecord[] })
  }) as typeof recordInferenceUsage
  const deps = (prisma: PrismaClient, extra: Partial<AgentStorePrepareDeps> = {}): AgentStorePrepareDeps => ({
    log: (event) => { logged.push(event) },
    modelConfig: MODEL_CONFIG,
    prisma,
    readOrganizationHostLabel: async () => null,
    recordUsage,
    reviewModel: REVIEW_MODEL,
    runInference,
    ...extra,
  })
  return { calls, deps, logged, metered }
}

/** A rewrite answer: each item's text through `rewrite`, every count zero unless given. */
export const rewriteAnswer = (items: DataItem[], rewrite: (item: DataItem) => string, people = 0): string =>
  JSON.stringify({
    items: items.map((item) => ({
      id: item.id, removed: { links: 0, numbers: 0, organisations: 0, other: 0, people }, text: rewrite(item),
    })),
  })

export const judgeAnswer = (items: DataItem[], findings: (item: DataItem) => unknown[] = () => []): string =>
  JSON.stringify({ items: items.map((item) => ({ findings: findings(item), id: item.id })) })

export const job = (payload: unknown, attempt = 1, maxAttempts = 3) => ({ attempt, maxAttempts, payload })
