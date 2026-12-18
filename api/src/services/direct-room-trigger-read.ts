import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf, triggerSetUpByWhere } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { agentTriggerHolderWhere, mailRoutingTriggerVisibility, type AgentTriggerHolder } from '@nessie/team-admin'
import { loadViewerDirectRoom } from '@nessie/team-admin/agent-source-conversation'

import { canEditTicketTriggerBoard, ticketTriggerAuthorOf } from './ticket-trigger-board.js'

/**
 * The one rule for what a signed-in person who is not an owner or admin reads
 * of an agent's triggers (docs/standards/trigger-visibility.md → "A DM's
 * person"): in their own live DM with the agent, in their selected team, the
 * triggers they set up (`triggerSetUpByWhere`) that post into that DM. Owning
 * the room is the admission, so a shared, private and global agent's DM all
 * qualify; the Personal Assistant keeps its own arm. Each type keeps its own
 * read rule on top: a ticket trigger needs its board to be editable by them
 * now, a mailbox rule its mailbox rule (`mailRoutingTriggerVisibility`).
 *
 * The agent's Triggers tab, its Done list and activity
 * (`admitAgentTriggerRead`) and a trigger's own page (`createTriggerReader`)
 * all admit through this function. Callers ask it only for the person's own
 * session (`isPersonsOwnSession`); MCP and tokens never reach it. Null when
 * the person has no such DM, and for an owner or admin, who reads through the
 * manager arm and is never widened here.
 */
export const ownDirectRoomTriggerHolder = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  agentId: string,
  triggerId?: string,
): Promise<AgentTriggerHolder | null> => {
  if (actor.actor.actorType !== 'user' || isAdminActor(actor)) return null
  const userId = actor.actor.actorId
  const viewer = { organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant), userId }
  // Keyed rooms of this person with this agent bound; `loadViewerDirectRoom` decides which one is their DM.
  const candidates = await prisma.channel.findMany({
    where: {
      organizationId: viewer.organizationId, deletedAt: null, archivedAt: null, dmKey: { not: null },
      OR: [{ systemChannelType: null }, { systemChannelType: { not: 'personal_assistant' } }],
      members: { some: { userId } }, agentBindings: { some: { agentId } },
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  let channelId: string | null = null
  for (const candidate of candidates) {
    const room = await loadViewerDirectRoom(prisma, candidate.id, viewer)
    if (room?.agentId === agentId) {
      channelId = room.channelId
      break
    }
  }
  if (!channelId) return null

  // A detail read must never depend on the availability of an unrelated mailbox.
  const inRoom: Prisma.AgentTriggerWhereInput = { ...(triggerId ? { id: triggerId } : {}),
    AND: [triggerSetUpByWhere(userId), { OR: [
    { targetChannelId: channelId },
    { targetChannelId: null, targetThread: { is: { channelId } } },
  ] }] }
  const tickets = await prisma.agentTrigger.findMany({
    where: { AND: [{ agentId, type: 'ticket_changed' }, inRoom] },
    select: { id: true, type: true, config: true },
  })
  const lostBoard: string[] = []
  for (const ticket of tickets) {
    const author = ticketTriggerAuthorOf(ticket)
    if (!author || !await canEditTicketTriggerBoard(prisma, actor, author.boardId)) lostBoard.push(ticket.id)
  }
  const holder: AgentTriggerHolder = {
    authorUserId: null, teamId: viewer.teamId, viewerUserId: userId,
    ownDirectRoom: lostBoard.length ? { AND: [inRoom, { id: { notIn: lostBoard } }] } : inRoom,
  }
  const base = agentTriggerHolderWhere(agentId, holder, false)
  return { ...holder, mailboxRules: await mailRoutingTriggerVisibility(prisma, viewer, base, actor) }
}
