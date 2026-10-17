import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { ModelUsageTracker, PgRealtimeTransport, type ModelClient } from '@nessie/runtime'
import { OrganizationIdSchema, ProjectIdSchema, TeamIdSchema } from '@nessie/schemas'
import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

/** Genuine local authority and product-owned agent configuration rows for the tool suite. */
export const suite = 'c94f'
export const orgId = `00000000-0000-4000-8000-${suite}00000001`
const projectId = `00000000-0000-4000-8000-${suite}00000002`
const teamId = `00000000-0000-4000-8000-${suite}00000003`
const channelId = `00000000-0000-4000-8000-${suite}00000004`
const designerChannelId = `00000000-0000-4000-8000-${suite}00000005`
const threadId = `00000000-0000-4000-8000-${suite}00000006`
// A second team of the organisation, where a cross-team request stands.
const otherProjectId = `00000000-0000-4000-8000-${suite}00000007`
export const otherTeamId = `00000000-0000-4000-8000-${suite}00000008`

export const stewardUserId = `00000000-0000-4000-8000-${suite}00000010`
export const otherMemberUserId = `00000000-0000-4000-8000-${suite}00000011`
export const orgOwnerUserId = `00000000-0000-4000-8000-${suite}00000012`

export const personOwnedAgentId = `00000000-0000-4000-8000-${suite}00000020`
export const teamOwnedAgentId = `00000000-0000-4000-8000-${suite}00000021`
export const designerAgentId = `00000000-0000-4000-8000-${suite}00000022`

const userIds = [stewardUserId, otherMemberUserId, orgOwnerUserId]

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `designer-tools-${suite}` } })
  await prisma.user.createMany({
    data: userIds.map((id, index) => ({
      displayName: `Designer tools ${index}`,
      email: `designer-tools-${suite}-${index}@test.local`,
      id,
    })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: orgId, role: 'member', userId: stewardUserId },
      { organizationId: orgId, role: 'member', userId: otherMemberUserId },
      { organizationId: orgId, role: 'owner', userId: orgOwnerUserId },
    ],
  })
  await prisma.organizationPrincipal.createMany({ data: userIds.map(userId => ({ organizationId: orgId, userId })) })
  await prisma.project.create({
    data: { id: projectId, name: `p-${suite}`, organizationId: orgId },
  })
  await prisma.team.create({ data: { id: teamId, name: `t-${suite}`, projectId } })
  await prisma.project.create({
    data: { id: otherProjectId, name: `p2-${suite}`, organizationId: orgId },
  })
  await prisma.team.create({ data: { id: otherTeamId, name: `t2-${suite}`, projectId: otherProjectId } })
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  await prisma.project.update({ where: { id: otherProjectId }, data: { teamId: otherTeamId } })
  await prisma.teamMember.createMany({ data: [
    ...userIds.map(userId => ({ teamId, userId })),
    { teamId: otherTeamId, userId: orgOwnerUserId },
  ] })
  await prisma.channel.createMany({
    data: [
      {
        id: channelId,
        label: `pub-${suite}`,
        organizationId: orgId,
        projectId,
        slug: `pub-${suite}`,
        teamId,
        visibility: 'public',
      },
      {
        id: designerChannelId,
        label: `designer-${suite}`,
        organizationId: orgId,
        projectId,
        slug: `designer-${suite}`,
        teamId,
        visibility: 'public',
      },
    ],
  })
  await prisma.thread.create({
    data: { channelId: designerChannelId, id: threadId, title: `t-${suite}` },
  })
  await prisma.agent.createMany({
    data: [
      {
        id: personOwnedAgentId,
        name: `Person owned ${suite}`,
        organizationId: orgId,
        ownerUserId: stewardUserId,
        projectId,
        role: 'assistant',
        systemPrompt: 'Original instructions.',
        teamId,
      },
      {
        id: teamOwnedAgentId,
        name: `Team owned ${suite}`,
        organizationId: orgId,
        projectId,
        role: 'assistant',
        teamId,
      },
      {
        id: designerAgentId,
        name: `Agent Designer ${suite}`,
        organizationId: orgId,
        role: 'agent designer',
        systemManaged: true,
        systemPrompt: 'Blueprint instructions.',
      },
    ],
  })
  await prisma.agentBinding.createMany({
    data: [
      { agentId: personOwnedAgentId, channelId },
      { agentId: teamOwnedAgentId, channelId },
    ],
  })
}

const cleanup = async (prisma: PrismaClient) => {
  // Delete this fixture's tenant as a unit: projects and teams reference each
  // other, and neither owning link may be detached just to satisfy teardown.
  await prisma.organization.deleteMany({ where: { id: orgId } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
}

export const withDb = async (
  run: (prisma: PrismaClient, realtimeTransport: PgRealtimeTransport) => Promise<void>,
) => {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('The agent configuration fixture requires DATABASE_URL')
  const pool = new Pool({ connectionString })
  const realtimeTransport = new PgRealtimeTransport(pool, connectionString)
  const prisma = new PrismaClient()
  try {
    await cleanup(prisma)
    await seed(prisma)
    await run(prisma, realtimeTransport)
  } finally {
    try { await cleanup(prisma) } finally {
      await realtimeTransport.close()
      await pool.end()
      await prisma.$disconnect()
    }
  }
}

export const buildContext = (
  prisma: PrismaClient,
  realtimeTransport: PgRealtimeTransport,
  userId: string,
  // The team the run acts in; its room is loaded without one, so this is it.
  selectedTeamId = teamId,
): BuiltinToolRuntimeContext =>
  ({
    actorContext: {
      actionContext: { requestId: `request-${suite}`, teamId: TeamIdSchema.parse(selectedTeamId) },
      actor: { actorId: userId, actorType: 'user', roles: ['member'] },
      tenant: {
        organizationId: OrganizationIdSchema.parse(orgId),
        projectId: ProjectIdSchema.parse(selectedTeamId === teamId ? projectId : otherProjectId),
        teamId: TeamIdSchema.parse(selectedTeamId),
      },
    },
    agentId: designerAgentId,
    agentKind: 'shared',
    channel: {
      id: designerChannelId,
      organizationId: OrganizationIdSchema.parse(orgId),
      systemChannelType: 'system_agent',
    },
    consumedSources: createConsumedSourceSink(),
    ledgerIdentity: null,
    prisma,
    realtimeTransport,
    run: { id: `run-${suite}`, interactive: true, messageId: `message-${suite}`, threadId },
    toolCallId: `call-${suite}`,
  })

/** A configured model boundary which records a test failure for any inference. */
export const refusalModel = (): ModelClient => {
  const refused = async (): Promise<never> => { throw new Error('no generation may be attempted here') }
  return {
    chatModel: 'fixture-chat',
    embeddingModel: 'fixture-embedding',
    usage: new ModelUsageTracker(),
    chat: refused,
    chatResult: refused,
    chatJson: refused,
    embed: refused,
    embedMany: refused,
    fetchCompletion: refused,
    stream: async function* () { await refused() },
    close: () => {},
  }
}
