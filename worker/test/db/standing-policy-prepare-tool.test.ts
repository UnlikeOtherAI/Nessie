import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient, type Prisma } from '@prisma/client'
import { ExecutorCapabilityDescriptorSchema } from '@nessie/schemas'
import {
  AGENT_DESIGNER_BLUEPRINT,
  AGENT_DESIGNER_SLUG,
  ensureGlobalAgentBootstrap,
} from '@nessie/team-admin'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runExecutorInspectTool } from '../../src/run/pa-tools/executors.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'

type Home = { dmKey: string | null; id: string; projectId: string; teamId: string; threadId: string }

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const [author, colleague] = await Promise.all(['Ondrej', 'Colleague'].map((displayName) => prisma.user.create({
    data: { displayName, email: `${displayName.toLowerCase()}-${suffix}@example.test` },
  })))
  const organization = await prisma.organization.create({ data: { name: `inspect-tool-${suffix}` } })
  const organizationId = organization.id
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, role: 'owner', userId: author!.id },
      { organizationId, role: 'member', userId: colleague!.id },
    ],
  })
  const project = await prisma.project.create({ data: { name: `project-${suffix}`, organizationId } })
  await prisma.projectMember.create({ data: { projectId: project.id, role: 'member', userId: colleague!.id } })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: [
    { teamId: team.id, role: 'owner', userId: author!.id },
    { teamId: team.id, role: 'member', userId: colleague!.id },
  ] })
  const descriptor = ExecutorCapabilityDescriptorSchema.parse({
    codingSessions: {
      agents: ['claude'], allowedToolCount: 2, configDigest: `sha256:${'c'.repeat(64)}`, environmentNames: [],
      maxBudgetUsd: { claude: 5 }, maxLiveSessionsPerOwner: 3,
      mergeCommands: ['git push', 'gh pr create', 'gh pr checks', 'gh pr merge'],
      unaskedCommands: 'listed',
      permissionMode: { claude: 'acceptEdits' }, rootNames: ['nessie'], serverName: 'coding-sessions',
    },
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 2 },
    localPolicyDigest: `sha256:${'1'.repeat(64)}`,
    mcpServers: ['coding-sessions'],
    operationKeys: ['mcp.tools', 'mcp.call'],
    platform: { architecture: 'x64', os: 'windows', osMajorVersion: 26100 },
    profiles: ['workspace_sandbox'],
    protocolVersion: 1,
    revision: 1,
    sandboxBackend: 'none',
    supervisor: 'service',
  })
  const executor = await prisma.executor.create({
    data: {
      capabilityRevisions: {
        create: {
          descriptor: descriptor as unknown as Prisma.InputJsonValue, localPolicyDigest: descriptor.localPolicyDigest,
          reviewStatus: 'active', revision: 1, signature: 'reviewed',
        },
      },
      label: 'Minis', lastSeenAt: new Date(), organizationId, pairingOwnerUserId: author!.id,
      pairingTeamId: team.id,
      privateAssignments: { create: { principalKind: 'user', role: 'admin', userId: author!.id } },
      profiles: ['workspace_sandbox'], scopeKind: 'private', status: 'online',
    },
  })
  const homeOf = async (userId: string): Promise<{ agentId: string; home: Home }> => {
    const bootstrap = await ensureGlobalAgentBootstrap(prisma, {
      blueprint: AGENT_DESIGNER_BLUEPRINT, organizationId, teamId: team.id, userId,
    })
    const home = await prisma.channel.findUniqueOrThrow({
      where: { id: bootstrap.channelId },
      select: { dmKey: true, id: true, projectId: true, teamId: true, threads: { select: { id: true } } },
    })
    return {
      agentId: bootstrap.agentId,
      home: {
        dmKey: home.dmKey, id: home.id, projectId: home.projectId, teamId: home.teamId,
        threadId: home.threads[0]!.id,
      },
    }
  }
  const authorHome = await homeOf(author!.id)
  const colleagueHome = await homeOf(colleague!.id)
  assert.equal(authorHome.agentId, colleagueHome.agentId)
  await prisma.executorPrivateAssignment.create({ data: {
    executorId: executor.id, principalKind: 'agent', agentId: authorHome.agentId, role: 'use',
  } })
  await prisma.executorAgentOperationGrant.create({ data: {
    executorId: executor.id, agentId: authorHome.agentId, operationKey: 'mcp.tools', state: 'allowed',
    authorizationRevision: executor.authorizationRevision, updatedByUserId: author!.id,
  } })
  return {
    authorHome,
    authorId: author!.id,
    colleagueHome,
    colleagueId: colleague!.id,
    executorId: executor.id,
    organizationId,
    selectedTeamId: team.id,
    cleanup: async () => {
      await prisma.executor.deleteMany({ where: { id: executor.id } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [author!.id, colleague!.id] } } })
    },
  }
}
type Seed = Awaited<ReturnType<typeof seed>>

/** A tool call as run setup would build it: which agent, where, for whom, and whether a person is on the turn. */
const contextFor = async (
  prisma: PrismaClient,
  s: Seed,
  input: {
    agent: { id: string; kind: 'shared'; name: string; systemSlug: string | null }
    channel: { dmKey: string | null; id: string; projectId: string; systemChannelType: string | null; teamId: string }
    interactive: boolean
    requesterId: string
    threadId: string
  },
): Promise<BuiltinToolRuntimeContext> => {
  const run = await prisma.run.create({ data: { agentId: input.agent.id, status: 'running', threadId: input.threadId } })
  const consumedSources = createConsumedSourceSink()
  const runContext: RunContext = {
    agent: {
      agentKind: input.agent.kind, effort: 'medium', executionMode: 'inference', id: input.agent.id, model: null,
      name: input.agent.name, parentAgentId: null, provider: null, systemPrompt: null,
      systemSlug: input.agent.systemSlug,
    },
    boundAgentIds: [],
    channel: {
      dmKey: input.channel.dmKey, id: input.channel.id, organizationId: s.organizationId,
      projectId: input.channel.projectId, systemChannelType: input.channel.systemChannelType,
      teamId: input.channel.teamId, visibility: input.channel.systemChannelType ? 'private' : 'public',
    },
    consumedSources,
    run: { createdAt: new Date(), id: run.id, replyPlacement: null, threadId: input.threadId },
    task: { id: randomUUID() },
  } as RunContext
  return {
    actorContext: {
      actionContext: {
        effectiveUserId: input.requesterId,
        ...(input.interactive ? { interactive: true } : {}),
        requestId: randomUUID(),
      },
      actor: { actorId: input.requesterId, actorType: 'user' },
      // The Designer's DM sits under a hidden system team inside the reader's selected team.
      tenant: { organizationId: s.organizationId, projectId: input.channel.projectId, teamId: s.selectedTeamId },
    },
    agentId: input.agent.id,
    agentKind: input.agent.kind,
    channel: {
      id: input.channel.id, organizationId: s.organizationId, systemChannelType: input.channel.systemChannelType,
    },
    consumedSources,
    ledgerIdentity: null,
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: {
      id: run.id, interactive: input.interactive, messageId: randomUUID(), originatingUserId: input.requesterId,
      threadId: input.threadId,
    },
    runContext,
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
}

const designerIn = (s: Seed, who: 'author' | 'colleague', interactive = true) => {
  const { agentId, home } = who === 'author' ? s.authorHome : s.colleagueHome
  return {
    agent: { id: agentId, kind: 'shared' as const, name: 'Agent Designer', systemSlug: AGENT_DESIGNER_SLUG },
    channel: { ...home, systemChannelType: 'system_agent' },
    interactive,
    requesterId: who === 'author' ? s.authorId : s.colleagueId,
    threadId: home.threadId,
  }
}

runDatabaseTest('on-demand inspection describes Computers access without exposing another person’s private machine', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const context = await contextFor(prisma, s, designerIn(s, 'author'))
  const inspect = () => runExecutorInspectTool(context, { executorId: s.executorId })
  const ownerView = (await inspect()).outputPreview
  assert.match(ownerView, /manage=true/)
  assert.match(ownerView, /ticket work: uses existing agent access in Computers; computer is online/)
  await assert.rejects(runExecutorInspectTool(await contextFor(prisma, s, designerIn(s, 'colleague')), {
    executorId: s.executorId,
  }), { message: 'Computer not found.' })
  const revision = await prisma.executorCapabilityRevision.findFirstOrThrow({ where: { executorId: s.executorId } })
  const descriptor = ExecutorCapabilityDescriptorSchema.parse(revision.descriptor)
  assert.ok(descriptor.codingSessions)
  descriptor.codingSessions.maxBudgetUsd = { claude: null }
  await prisma.executorCapabilityRevision.update({ where: { id: revision.id }, data: {
    descriptor: descriptor as unknown as Prisma.InputJsonValue,
  } })
  const inspected = (await inspect()).outputPreview
  assert.match(inspected, /ticket work: uses existing agent access in Computers; computer is online/)
  assert.doesNotMatch(inspected, /ticket work: not yet|approve the new revision/)
  await prisma.executorPrivateAssignment.update({
    where: { executorId_userId: { executorId: s.executorId, userId: s.authorId } },
    data: { invalidatedAt: new Date() },
  })
  await assert.rejects(inspect, { message: 'Computer not found.' }, 'the agent grant cannot replace the reader’s revoked grant')
})
