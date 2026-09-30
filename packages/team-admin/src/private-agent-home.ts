import type { Prisma, PrismaClient } from '@prisma/client'
import { parseChannelId } from '@nessie/schemas'
import { freshTeamAuthority } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'

import { ensureDefaultThread } from './channel-records.js'
import { ensureSharedChannelRootInTransaction } from './channel-create.js'
import { privateAgentHomeDmKey } from './private-agent-home-key.js'

export { privateAgentHomeDmKey } from './private-agent-home-key.js'

type TransactionClient = PrismaClient | Prisma.TransactionClient

export const ensurePrivateAgentHome = async (
  prisma: TransactionClient,
  input: {
    agentId: string
    label: string
    organizationId: string
    ownerUserId: string
    teamId: string | undefined
  },
): Promise<string> => {
  if (!input.teamId) {
    throw new Error('PRIVATE_AGENT_HOME_TEAM_REQUIRED')
  }

  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== input.organizationId || authority.scope.teamId !== input.teamId
    || authority.scope.principalKind !== 'user' || authority.scope.principalId !== input.ownerUserId) {
    throw new TeamScopeError('A private agent home must retain its original owner and Team.')
  }
  const createHome = async (tx: Prisma.TransactionClient): Promise<string> => {
    const root = await ensureSharedChannelRootInTransaction(tx, input.organizationId)
    if (root.teamId !== input.teamId) throw new TeamScopeError()
    const dmKey = privateAgentHomeDmKey(input)
    const channel = await tx.channel.upsert({
      where: { organizationId_teamId_dmKey: {
        organizationId: input.organizationId, teamId: authority.scope.teamId, dmKey,
      } },
      create: {
        dmKey,
        label: input.label,
        organizationId: input.organizationId,
        projectId: root.projectId,
        teamId: input.teamId,
        type: 'dm',
        visibility: 'private',
        members: { create: { userId: input.ownerUserId } },
      },
      update: {
        label: input.label,
        organizationId: input.organizationId,
        projectId: root.projectId,
        teamId: input.teamId,
        type: 'dm',
        visibility: 'private',
        systemChannelType: null,
      },
      select: { id: true },
    })

    await tx.channelMember.upsert({
      where: { channelId_userId: { channelId: channel.id, userId: input.ownerUserId } },
      create: { channelId: channel.id, userId: input.ownerUserId },
      update: {},
    })
    await tx.channelMember.deleteMany({
      where: { channelId: channel.id, userId: { not: input.ownerUserId } },
    })
    await ensureDefaultThread(tx, channel.id)

    // Home bindings are the one structural exception to `bindAgentToChannel`:
    // the migration trigger independently proves this exact DM belongs to this
    // exact private agent and owner before accepting the row.
    await tx.agentBinding.createMany({
      data: [{ agentId: input.agentId, channelId: channel.id }],
      skipDuplicates: true,
    })

    return parseChannelId(channel.id)
  }
  return '$transaction' in prisma ? prisma.$transaction(createHome) : createHome(prisma)
}
