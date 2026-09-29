import type { PrismaClient } from '@prisma/client'
import { buildOwnedAgentWhere } from '@nessie/db'
import {
  channelTeamInclude,
  ensurePrivateAgentHome,
  mapChannelRecord,
  privateAgentHomeDmKey,
} from '@nessie/team-admin'

import {
  resolveSystemAgentConversation,
  type SystemAgentConversationOutcome,
} from './system-agent-conversations.js'

/**
 * Addressing your own private agent from "New message".
 *
 * A private agent already has the one conversation it may ever have: its
 * owner-only home DM (`agent:{org}:{owner}:{agent}`), created with it. The
 * database refuses to bind it anywhere else (`reject_private_agent_binding`),
 * so the ordinary path — a new per-person DM with the agent bound in — could
 * only ever fail, and it failed after committing the empty channel, which is
 * how a first message to a private agent turned into "Could not start chat."
 * and a stray room nobody could post in. Addressing it resolves to the home
 * instead, exactly as addressing a DM-homed system agent does, and for the same
 * reason it is member-level: opening your own agent's home is not placement.
 *
 * Only the agent's live owner resolves it — the same stewardship arm every
 * agent list reads (`buildOwnedAgentWhere`) — so anyone else, an organisation
 * owner included, gets `none` and the ordinary path's refusal, which is what an
 * agent they cannot see has always answered.
 */
export const resolvePrivateAgentConversation = async (
  prisma: PrismaClient,
  input: {
    agentIds: string[]
    organizationId: string
    /** The caller's session team: where a home missing its channel is re-provisioned. */
    teamId: string
    userId: string
    userIds: string[]
  },
): Promise<SystemAgentConversationOutcome> => {
  const agentIds = Array.from(new Set(input.agentIds))
  if (agentIds.length === 0) {
    return { kind: 'none' }
  }
  const agent = await prisma.agent.findFirst({
    where: {
      ...buildOwnedAgentWhere({ organizationId: input.organizationId, userId: input.userId }),
      deletedAt: null,
      id: { in: agentIds },
      organizationId: input.organizationId,
      systemManaged: false,
      visibility: 'private',
    },
    select: { id: true, name: true, teamId: true },
  })
  if (!agent) {
    return { kind: 'none' }
  }

  // Its home holds exactly its owner and no other agent may join the owner's
  // private agent there, so it cannot share a conversation with anyone.
  const otherUserIds = input.userIds.filter((userId) => userId !== input.userId)
  if (agentIds.length > 1 || otherUserIds.length > 0) {
    return { agentName: agent.name, kind: 'exclusive' }
  }

  const dmKey = privateAgentHomeDmKey({
    agentId: agent.id,
    organizationId: input.organizationId,
    ownerUserId: input.userId,
  })
  const existing = await prisma.channel.findUnique({ where: { dmKey }, include: channelTeamInclude })
  // Creation provisions the home atomically, but nothing backfilled one for a
  // private agent older than homes. Re-provision through the one provisioner —
  // in a transaction, because the home's owner-only member check is deferred
  // to commit — rather than refuse an agent its owner can see.
  const channel = existing ?? await prisma.channel.findUniqueOrThrow({
    where: {
      id: await prisma.$transaction((tx) => ensurePrivateAgentHome(tx, {
        agentId: agent.id,
        label: agent.name,
        organizationId: input.organizationId,
        ownerUserId: input.userId,
        teamId: agent.teamId ?? input.teamId,
      })),
    },
    include: channelTeamInclude,
  })
  return { channel: await mapChannelRecord(prisma, channel, input.userId), kind: 'channel' }
}

/**
 * Addressing an agent that already has a home DM with this person: a DM-homed
 * system agent (`resolveSystemAgentConversation`) or their own private agent.
 * `none` means neither was named, and the caller takes the ordinary path.
 */
export const resolveHomeAgentConversation = async (
  prisma: PrismaClient,
  input: Parameters<typeof resolvePrivateAgentConversation>[1],
): Promise<SystemAgentConversationOutcome> => {
  const system = await resolveSystemAgentConversation(prisma, input)
  return system.kind === 'none' ? resolvePrivateAgentConversation(prisma, input) : system
}
