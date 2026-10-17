import { PrismaClient } from '@prisma/client'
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
  await prisma.agentBinding.deleteMany({
    where: { channelId: { in: [channelId, designerChannelId] } },
  })
  await prisma.thread.deleteMany({ where: { id: threadId } })
  // Updating an agent writes its canonical core documents into a knowledge
  // space the agent owns; that home references the agent, so it goes first.
  await prisma.knowledgeSpace.deleteMany({ where: { organizationId: orgId } })
  await prisma.agent.deleteMany({ where: { organizationId: orgId } })
  await prisma.channel.deleteMany({ where: { id: { in: [channelId, designerChannelId] } } })
  await prisma.team.deleteMany({ where: { id: { in: [teamId, otherTeamId] } } })
  await prisma.project.deleteMany({ where: { id: { in: [projectId, otherProjectId] } } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

export const withDb = async (run: (prisma: PrismaClient) => Promise<void>) => {
  const prisma = new PrismaClient()
  try {
    await cleanup(prisma)
    await seed(prisma)
    await run(prisma)
  } finally {
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

export const buildContext = (
  prisma: PrismaClient,
  userId: string,
  // The team the run acts in; its room is loaded without one, so this is it.
  selectedTeamId = teamId,
): BuiltinToolRuntimeContext =>
  ({
    actorContext: {
      actionContext: { requestId: `request-${suite}`, teamId: selectedTeamId },
      actor: { actorId: userId, actorType: 'user', roles: ['member'] },
      tenant: {
        organizationId: orgId,
        projectId: selectedTeamId === teamId ? projectId : otherProjectId,
        teamId: selectedTeamId,
      },
    },
    agentId: designerAgentId,
    agentKind: 'shared',
    channel: {
      id: designerChannelId,
      organizationId: orgId,
      systemChannelType: 'system_agent',
    },
    consumedSources: createConsumedSourceSink(),
    ledgerIdentity: null,
    prisma,
    realtimeTransport: {},
    run: { id: `run-${suite}`, interactive: true, messageId: `message-${suite}`, threadId },
    toolCallId: `call-${suite}`,
  }) as unknown as BuiltinToolRuntimeContext

