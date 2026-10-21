import type { Prisma } from '@prisma/client'
import { NEWSLETTER_ACTIVITY_EVENT } from '@nessie/schemas'

import { isChannelBindableAgent } from './agent-record.js'
import { ensureSharedChannelRootInTransaction } from './channel-create.js'
import { bindCommsRoomAgent } from './comms-endpoint-room.js'
import type { InternalEventInstallHooks } from './internal-event-install-hooks.js'

/*
 * Who may hold a `newsletter.activity` trigger and where its threads open
 * (docs/standards/newsletter.md → "Follow-up"). Choosing the agent in Clients ›
 * Newsletter is the whole setup, so nobody picks a channel: the event owns one
 * shared room per team, where every campaign's follow-up is a thread the team
 * can read and answer approval cards in.
 */

type Tx = Prisma.TransactionClient

/** The room's name, and the names tried after it when a channel that cannot be the room holds it. */
const ROOM_NAME = 'newsletter-follow-up'
const ROOM_NAME_ATTEMPTS = 10
const ROOM_DESCRIPTION = 'What agents did about newsletter opens, clicks and unsubscribes, and their approval '
  + 'requests. The campaigns themselves are in Clients › Newsletter.'

/** An ordinary shared room every member of the team can open: nothing a private channel's members alone may read. */
const SHARED_ROOM = {
  archivedAt: null, deletedAt: null, systemChannelType: null, type: 'standard', visibility: 'public',
} as const

/**
 * A team agent that is not archived: the one kind a shared room may hold.
 * A private agent is its owner's alone, and the database refuses to bind one
 * anywhere but its owner's home.
 */
const loadFollowUpAgent = async (tx: Tx, input: { organizationId: string; agentId: string }) => {
  const agent = await tx.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId },
    select: {
      agentKind: true, deletedAt: true, executionMode: true, systemManaged: true, teamId: true, visibility: true,
    },
  })
  return agent && agent.teamId && !agent.systemManaged && agent.deletedAt === null && agent.visibility === 'team'
    && isChannelBindableAgent(agent)
    ? { teamId: agent.teamId }
    : null
}

/**
 * The team's follow-up room: the one its agents already follow up in, else an
 * ordinary public channel in the team's shared rooms. Found through the
 * triggers that use it rather than by its name, so a renamed room stays the
 * room. Serialised per team by the shared-room root's lock.
 */
export const ensureNewsletterFollowUpRoom = async (
  tx: Tx,
  input: { organizationId: string; teamId: string },
): Promise<string> => {
  const root = await ensureSharedChannelRootInTransaction(tx, input)
  const inUse = await tx.agentTrigger.findFirst({
    where: {
      eventName: NEWSLETTER_ACTIVITY_EVENT,
      agent: { organizationId: input.organizationId, teamId: input.teamId },
      targetChannel: { is: { ...SHARED_ROOM, projectId: root.projectId } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { targetChannelId: true },
  })
  if (inUse?.targetChannelId) return inUse.targetChannelId
  for (let attempt = 1; attempt <= ROOM_NAME_ATTEMPTS; attempt += 1) {
    const name = attempt === 1 ? ROOM_NAME : `${ROOM_NAME}-${attempt}`
    // The unique index is on live standard channels of the project: asking
    // first keeps a refused insert from aborting the caller's transaction.
    const holder = await tx.channel.findFirst({
      where: { projectId: root.projectId, slug: name, type: 'standard', archivedAt: null },
      select: { id: true, deletedAt: true, systemChannelType: true, visibility: true },
    })
    if (!holder) {
      const room = await tx.channel.create({
        data: {
          description: ROOM_DESCRIPTION,
          label: name,
          organizationId: input.organizationId,
          projectId: root.projectId,
          slug: name,
          teamId: root.teamId,
          visibility: 'public',
        },
        select: { id: true },
      })
      return room.id
    }
    if (holder.deletedAt === null && holder.systemChannelType === null && holder.visibility === 'public') return holder.id
  }
  throw new Error(`No name is free for the newsletter follow-up room of team ${input.teamId}.`)
}

export const newsletterActivityInstallHooks: InternalEventInstallHooks = {
  /**
   * A person puts a team agent on newsletter follow-up, and an agent holds one
   * such trigger: a fire names the agent, so a second would wake it twice for
   * the same batch.
   */
  authorize: async (tx, { organizationId, author, agent, triggerId }) => {
    if (!author) {
      return { path: 'config', reason: 'a newsletter\'s follow-up agent is chosen by a person, in Clients › Newsletter' }
    }
    if (!await loadFollowUpAgent(tx, { organizationId, agentId: agent.id })) {
      return {
        path: 'config',
        reason: `${agent.name} cannot follow up on newsletters: only a team agent that is not archived may`,
      }
    }
    const other = await tx.agentTrigger.findFirst({
      where: {
        agentId: agent.id, eventName: NEWSLETTER_ACTIVITY_EVENT, ...(triggerId ? { id: { not: triggerId } } : {}),
      },
      select: { id: true },
    })
    if (other) {
      return {
        path: 'config',
        reason: `${agent.name} already has a newsletter follow-up trigger (triggerId=${other.id}); edit or resume that one`,
        triggerId: other.id,
      }
    }
    return null
  },
  /** The agent's team's follow-up room, created on its first agent, with this agent in it. */
  resolveTargetChannel: async (tx, { organizationId, agentId }) => {
    const agent = await loadFollowUpAgent(tx, { organizationId, agentId })
    if (!agent) throw new Error(`Agent ${agentId} cannot follow up on newsletters.`)
    const channelId = await ensureNewsletterFollowUpRoom(tx, { organizationId, teamId: agent.teamId })
    await bindCommsRoomAgent(tx, { channelId, agentId })
    return { channelId }
  },
}
