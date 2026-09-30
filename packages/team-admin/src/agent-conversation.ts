import { Prisma, type PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'

import { ensureDefaultThread } from './channel-records.js'
import { privateAgentHomeDmKey } from './private-agent-home.js'
import { ensureSharedChannelRootInTransaction } from './channel-create.js'

type TransactionClient = PrismaClient | Prisma.TransactionClient

const isUniqueConstraintError = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

/**
 * Where a person and an agent talk.
 *
 * Two shapes, because an agent has two: a **private** agent has one home DM,
 * provisioned with it and owned by its owner, and a **shared** agent has one DM
 * per person who has ever addressed it. Both are keyed, both are idempotent,
 * and this is the only place either key is spelled.
 *
 * Lifted out of `api/src/services/channel-dms.ts` when the board watchers
 * needed to reach an agent from the worker, which cannot import the API. That
 * route still owns the interactive flow — permissions, the record it returns —
 * and calls `ensureSharedAgentDm` for the part that is the same either way.
 */

export const agentDmKey = (input: {
  agentId: string
  organizationId: string
  teamId: string
  userId: string
}): string =>
  [input.organizationId, input.teamId, input.userId, 'agent', input.agentId].join(':')

/**
 * The DM between one person and one shared agent, created if it is not there.
 *
 * Keeps the caller's independently admitted original Team and person. The
 * caller still decides the agent's product access; attribution never widens
 * this home to a sibling Team or another person's private conversation.
 */
export const ensureSharedAgentDm = async (
  prisma: TransactionClient,
  input: {
    agentId: string
    agentName: string
    organizationId: string
    projectId: string
    teamId: string
    userId: string
  },
): Promise<string> => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== input.organizationId || original.scope.teamId !== input.teamId
    || original.scope.principalKind !== 'user' || original.scope.principalId !== input.userId) {
    throw new TeamScopeError()
  }
  const dmKey = agentDmKey(input)
  const where = { organizationId_teamId_dmKey: {
    organizationId: input.organizationId, teamId: input.teamId, dmKey,
  } }
  let channel: { id: string }
  try {
    channel = await prisma.channel.upsert({
      where,
      create: {
        dmKey,
        label: input.agentName,
        organizationId: input.organizationId,
        projectId: input.projectId,
        teamId: input.teamId,
        type: 'dm',
        visibility: 'private',
        members: { create: { userId: input.userId, role: 'owner' } },
      },
      update: {},
      select: { id: true },
    })
  } catch (error) {
    // Two callers can reach the same new DM at once — a wake racing the person
    // opening it. The upsert is not atomic against that, so the loser re-reads
    // rather than failing a notification pass that had nothing wrong with it.
    if (!isUniqueConstraintError(error)) throw error
    channel = await prisma.channel.findUniqueOrThrow({ where, select: { id: true } })
  }
  await prisma.agentBinding.createMany({
    data: [{ agentId: input.agentId, channelId: channel.id }],
    skipDuplicates: true,
  })
  await freshTeamAuthority()
  return channel.id
}

export type AgentConversationTarget = { channelId: string; threadId: string }

/**
 * The thread a board watcher's wake lands in.
 *
 * Returns null rather than inventing a home for an agent that has none: a
 * system-managed agent and the personal assistant own no automation at all
 * (`createAgentTrigger` refuses both for the same reason), so a watcher naming
 * one could never be delivered. The watcher routes refuse it at the point it is
 * added, which is where a person can still do something about it.
 */
export const resolveAgentConversation = async (
  prisma: TransactionClient,
  input: {
    agentId: string
    organizationId: string
    /** Whose DM to use for a shared agent — the person who added the watcher. */
    onBehalfOfUserId: string
    /**
     * The original independently admitted real Team. It is a comparison field,
     * never a replacement selection or an authority supplied by the caller.
     */
    teamId: string
  },
): Promise<AgentConversationTarget | null> => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== input.organizationId || original.scope.teamId !== input.teamId
    || original.scope.principalKind !== 'user' || original.scope.principalId !== input.onBehalfOfUserId) {
    throw new TeamScopeError()
  }
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId, teamId: original.scope.teamId },
    select: {
      id: true,
      name: true,
      agentKind: true,
      systemManaged: true,
      systemSlug: true,
      visibility: true,
      ownerUserId: true,
      projectId: true,
    },
  })
  await freshTeamAuthority()
  if (!agent) return null
  if (agent.systemManaged || agent.systemSlug || agent.agentKind === 'personal_assistant') {
    return null
  }

  // A private agent's home was provisioned with it and belongs to its owner —
  // not to whoever put it on a watch list. Waking it anywhere else would be a
  // second home for an agent that has one.
  if (agent.visibility === 'private') {
    if (!agent.ownerUserId || agent.ownerUserId !== original.scope.principalId) return null
    const dmKey = privateAgentHomeDmKey({
      agentId: agent.id,
      organizationId: input.organizationId,
      ownerUserId: agent.ownerUserId,
    })
    const home = await prisma.channel.findUnique({ where: { organizationId_teamId_dmKey: {
      organizationId: input.organizationId, teamId: input.teamId, dmKey,
    } }, select: { id: true } })
    // Re-provision rather than refuse: an agent that predates the home
    // provisioner still has an owner and a team, and the ensure is idempotent.
    if (!home) return null
    return { channelId: home.id, threadId: await ensureDefaultThread(prisma, home.id) }
  }

  const root = await ensureSharedChannelRootInTransaction(prisma, input.organizationId)
  if (root.teamId !== input.teamId) return null

  const channelId = await ensureSharedAgentDm(prisma, {
    agentId: agent.id,
    agentName: agent.name,
    organizationId: input.organizationId,
    projectId: root.projectId,
    teamId: input.teamId,
    userId: input.onBehalfOfUserId,
  })
  return { channelId, threadId: await ensureDefaultThread(prisma, channelId) }
}
