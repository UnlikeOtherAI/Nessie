import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseThreadId,
  parseUserId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { createAgentRecord, writeAgentFinancialBoundary } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { resolveRunFinancialBoundary } from '../../src/run/execute/financial-boundary.js'
import type { ToolAuthorizationContext, ToolAuthorizationHooks } from '../../src/run/execute/tool-authorization.js'
import type { RunContext } from '../../src/run/execute/types.js'

// Shared by the drafts-only boundary suites in this directory; not a test file
// itself (`test:db` globs `*.test.ts`). One organisation per seed, one person
// who owns a private agent with its home conversation, removed with the test.

export type BoundarySeed = {
  agentId: string
  homeId: string
  organizationId: string
  ownerId: string
  projectId: string
  teamId: string
  threadId: string
}

type Cleanable = { after: (fn: () => Promise<void>) => void }

export const seedBoundary = async (
  prisma: PrismaClient,
  t: Cleanable,
  input: { draftsOnly: boolean; name?: string },
): Promise<BoundarySeed> => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `financial-boundary-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `financial-boundary-${suffix}` } })
  t.after(async () => {
    // Every job a run start enqueued for this organisation, and nothing else.
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM queue_jobs
      WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}`)
    await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: owner.id } })
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: owner.id },
  })
  const project = await prisma.project.create({ data: { name: `project-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  const agent = await createAgentRecord(prisma, {
    name: input.name ?? 'Bookkeeper',
    organizationId: organization.id,
    ownerUserId: owner.id,
    role: 'assistant',
    teamId: team.id,
    visibility: 'private',
  })
  assert.ok(agent.homeChannelId)
  if (input.draftsOnly) await writeAgentFinancialBoundary(prisma, { agentId: agent.id, boundary: 'drafts_only' })
  const home = await prisma.channel.findUniqueOrThrow({
    where: { id: agent.homeChannelId },
    select: { id: true, threads: { select: { id: true } } },
  })
  return {
    agentId: agent.id, homeId: home.id, organizationId: organization.id, ownerId: owner.id,
    projectId: project.id, teamId: team.id, threadId: home.threads[0]!.id,
  }
}

/** A second agent of the same person and organisation, unconfined unless asked. */
export const seedSecondAgent = async (
  prisma: PrismaClient,
  s: BoundarySeed,
  input: { draftsOnly: boolean; name: string },
): Promise<{ agentId: string; homeId: string; threadId: string }> => {
  const agent = await createAgentRecord(prisma, {
    name: input.name, organizationId: s.organizationId, ownerUserId: s.ownerId, role: 'assistant',
    teamId: s.teamId, visibility: 'private',
  })
  assert.ok(agent.homeChannelId)
  if (input.draftsOnly) await writeAgentFinancialBoundary(prisma, { agentId: agent.id, boundary: 'drafts_only' })
  const home = await prisma.channel.findUniqueOrThrow({
    where: { id: agent.homeChannelId }, select: { threads: { select: { id: true } } },
  })
  return { agentId: agent.id, homeId: agent.homeChannelId, threadId: home.threads[0]!.id }
}

/** The person the run acts for, in the agent's home. */
export const actorFor = (s: BoundarySeed, extra: Partial<AuthorizedActionContext> = {}): AuthorizedActionContext => ({
  actor: { actorId: s.ownerId, actorType: 'user', roles: ['owner'] },
  actionContext: {
    agentId: parseAgentId(s.agentId),
    channelId: parseChannelId(s.homeId),
    effectiveUserId: parseUserId(s.ownerId),
    requestId: randomUUID(),
    threadId: parseThreadId(s.threadId),
  },
  tenant: {
    organizationId: parseOrganizationId(s.organizationId),
    projectId: parseProjectId(s.projectId),
    teamId: parseTeamId(s.teamId),
  },
  ...extra,
})

/**
 * A run's context as `loadRunContext` assembles it for this seed, with the
 * boundary resolved by the real resolver from the rows as they stand.
 */
export const contextFor = async (prisma: PrismaClient, s: BoundarySeed, runId: string): Promise<RunContext> => {
  const run = await prisma.run.findUniqueOrThrow({
    where: { id: runId },
    select: { agent: { select: { financialBoundary: true } }, financialBoundary: true, triggerMessageId: true },
  })
  return {
    agent: {
      agentKind: 'shared', effort: 'medium', executionMode: 'inference', id: s.agentId, model: null,
      name: 'Bookkeeper', ownerUserId: s.ownerId, parentAgentId: null, provider: null, systemPrompt: null,
      visibility: 'private',
    },
    boundAgentIds: [],
    channel: {
      dmKey: `agent:${s.organizationId}:${s.ownerId}:${s.agentId}`, id: s.homeId,
      organizationId: s.organizationId, projectId: s.projectId, systemChannelType: null,
      teamId: s.teamId, visibility: 'private',
    },
    consumedSources: createConsumedSourceSink(),
    run: {
      createdAt: new Date(),
      financialBoundary: await resolveRunFinancialBoundary(prisma, {
        agentBoundary: run.agent.financialBoundary, agentId: s.agentId,
        messageIds: run.triggerMessageId ? [run.triggerMessageId] : [],
        runBoundary: run.financialBoundary, runId,
      }),
      id: runId,
      replyPlacement: null,
      threadId: s.threadId,
    },
    task: { id: (await prisma.task.findFirstOrThrow({ where: { runId }, select: { id: true } })).id },
  }
}

/** A run of the seed's agent in its home, triggered by a person's message. */
export const runFor = async (
  prisma: PrismaClient,
  s: BoundarySeed,
  data: { continuationOfRunId?: string; financialBoundary?: 'none' | 'drafts_only'; status?: 'running' } = {},
): Promise<{ id: string; messageId: string }> => {
  const message = await prisma.message.create({
    data: { content: 'Sort out the supplier bills.', role: 'user', threadId: s.threadId, userId: s.ownerId },
  })
  const run = await prisma.run.create({
    data: {
      agentId: s.agentId,
      continuationOfRunId: data.continuationOfRunId ?? null,
      financialBoundary: data.financialBoundary ?? null,
      status: data.status ?? 'running',
      threadId: s.threadId,
      triggerMessageId: message.id,
    },
  })
  await prisma.task.create({
    data: { agentId: s.agentId, organizationId: s.organizationId, runId: run.id, status: 'inbox' },
  })
  return { id: run.id, messageId: message.id }
}

export const authFor = (
  s: BoundarySeed,
  messageId: string,
  toolNames: readonly string[],
  extra: Partial<ToolAuthorizationContext> = {},
): ToolAuthorizationContext => ({
  agentKind: 'shared',
  allowedToolIds: new Set(toolNames),
  liveRequester: true,
  maySuspendForApproval: true,
  parentAgentId: null,
  resolvedBuiltinToolIds: new Set(toolNames),
  resumeState: { actorContext: actorFor(s), interactive: true, messageId },
  toolPolicy: null,
  ...extra,
})

type HandoffGuard = ToolAuthorizationHooks['deepWaterHandoffGuard']

export const quietHooks: ToolAuthorizationHooks = {
  deepWaterHandoffGuard: { suppressBuiltin: async () => false } as unknown as HandoffGuard,
}

/** The `tool_denied` output a refusal hands the model. */
export const deniedOutput = (result: { output: string }): { reason: string; message: string; type: string } =>
  JSON.parse(result.output) as { reason: string; message: string; type: string }

/** Every `boundary.denied` row this run left. */
export const boundaryAudits = (prisma: PrismaClient, runId: string) => prisma.auditLog.findMany({
  where: { action: 'boundary.denied', resourceId: runId },
  orderBy: { createdAt: 'asc' },
})
