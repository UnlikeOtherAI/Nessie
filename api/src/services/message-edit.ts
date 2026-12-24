import type { Prisma, PrismaClient } from '@prisma/client'
import { isAgentCardResponseMessage, isResearchRunRefMessage, readTicketWorkStarted } from '@nessie/schemas'
import type { AuthorizedActionContext, TicketWorkStarted } from '@nessie/schemas'
import { selectedTeamIdOf, writeAuditEntryInTransaction } from '@nessie/db'
import { loadViewerDirectRoom } from '@nessie/team-admin/agent-source-conversation'
import { lockTicketWorkCard } from '@nessie/team-admin/ticket-work-conversation'

import { messageInclude, type MessageWithReactions } from './message-read-model.js'
import { canAdminPostInChannel } from './channel-posting-policy.js'

const isAccessNotice = (row: { role: string; metadata: Prisma.JsonValue }) =>
  row.role === 'system' && row.metadata !== null && typeof row.metadata === 'object'
  && !Array.isArray(row.metadata) && typeof row.metadata.channelAccess === 'string'

/**
 * Changing a message that already exists: an author's edit, and the soft delete
 * that leaves a tombstone.
 *
 * The only two writes in the messaging service that are not a *new* message, so
 * they carry the two rules that apply to a row already in a transcript: an edit
 * is author-only and refused outright on a card press or a research card
 * ([docs/standards/agent-cards.md](../../../docs/standards/agent-cards.md)), and
 * a delete blanks the content while keeping the row so pagination keysets and
 * reply anchors stay stable.
 */

export type UpdateMessageResult =
  | { kind: 'updated'; message: MessageWithReactions; unchanged?: boolean }
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  /** A card press, or the research card a person's research was started from. */
  | { kind: 'immutable'; record: 'card_response' | 'research_card' | 'confirmation' }

export const updateMessage = async (
  prisma: PrismaClient,
  input: { messageId: string; threadId: string; userId: string; content: string;
    actorContext?: AuthorizedActionContext },
): Promise<UpdateMessageResult> => {
  const existing = await prisma.message.findFirst({
    where: { id: input.messageId, threadId: input.threadId },
    select: { id: true, content: true, userId: true, role: true, deletedAt: true,
      metadata: true, requiresConfirmation: true,
      thread: { select: { channel: { select: {
        id: true, organizationId: true, teamId: true, type: true, systemChannelType: true,
        adminOnlyPosting: true, organization: { select: { externalOrgId: true } },
        team: { select: { externalTeamId: true } },
      } } } },
    },
  })
  if (!existing || existing.deletedAt) {
    return { kind: 'not_found' }
  }
  // Author-only edit.
  if (existing.userId !== input.userId || isAccessNotice(existing)) {
    return { kind: 'forbidden' }
  }
  if (existing.thread.channel.adminOnlyPosting && !(await canAdminPostInChannel(
    prisma, existing.thread.channel, input.userId, input.actorContext,
  ))) return { kind: 'forbidden' }
  if (existing.requiresConfirmation) return { kind: 'immutable', record: 'confirmation' }
  // A card press is a record, not a remark: the AgentCard row is the authority
  // and this message is its rendering in the chat and in the agent's
  // transcript. Editing it would put a "Deny" beside a card that says "Allow".
  // Deleting stays allowed — a tombstone changes nothing on the card.
  if (isAgentCardResponseMessage(existing.metadata)) {
    return { kind: 'immutable', record: 'card_response' }
  }
  // A research card points at its run, and its words are the topic the
  // person started it with: edited, it would name a research that is not the
  // one it shows. Deleting it stays allowed; the research is untouched.
  if (isResearchRunRefMessage(existing.metadata)) {
    return { kind: 'immutable', record: 'research_card' }
  }

  if (existing.content === input.content) {
    const current = await prisma.message.findFirst({
      where: { id: input.messageId, threadId: input.threadId },
      include: messageInclude,
    })
    if (!current || current.deletedAt) {
      return { kind: 'not_found' }
    }
    return { kind: 'updated', message: current, unchanged: true }
  }

  const message = await prisma.message.update({
    where: { id: input.messageId },
    data: { content: input.content, editedAt: new Date() },
    include: messageInclude,
  })
  return { kind: 'updated', message }
}

/**
 * The one message somebody other than its author deletes: a ticket work card
 * (its `ticketWorkStarted` marker, as the card writer stamps it on the agent's
 * top-level message) in the person's own one-person DM with that agent, in
 * their selected team (`loadViewerDirectRoom`), asked in their own signed-in
 * session. Deleting it mutes that work's news there
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2). An owner or
 * admin who is not the DM's person, a group DM, a token or a connected program
 * gets nothing here. Returns the card's work and ticket, and the room's team
 * (the one `loadViewerDirectRoom` resolves, never `Channel.teamId`, which is a
 * hidden system team for some agents' rooms), when the rule admits the delete,
 * null otherwise.
 */
const ownDirectRoomTicketCard = async (
  prisma: PrismaClient,
  existing: { role: string; agentId: string | null; rootMessageId: string | null; metadata: Prisma.JsonValue;
    thread: { channel: { id: string } } },
  input: { userId: string; actorContext?: AuthorizedActionContext; personsOwnSession?: boolean },
): Promise<{ card: TicketWorkStarted; actor: AuthorizedActionContext; teamId: string } | null> => {
  const actor = input.actorContext
  if (!input.personsOwnSession || !actor || actor.actor.actorId !== input.userId) return null
  if (existing.role !== 'assistant' || existing.rootMessageId !== null || !existing.agentId) return null
  const card = readTicketWorkStarted(existing.metadata)
  if (!card) return null
  const room = await loadViewerDirectRoom(prisma, existing.thread.channel.id, {
    organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant), userId: input.userId,
  })
  return room?.agentId === existing.agentId ? { card, actor, teamId: room.teamId } : null
}

export type SoftDeleteMessageResult =
  | { kind: 'deleted'; message: MessageWithReactions }
  | { kind: 'not_found' }
  | { kind: 'forbidden' }

export const softDeleteMessage = async (
  prisma: PrismaClient,
  input: {
    messageId: string
    threadId: string
    userId: string
    actorContext?: AuthorizedActionContext
    /**
     * The request is the person's own signed-in session (`isPersonsOwnSession`):
     * the only one that may delete a ticket work card in their agent DM.
     */
    personsOwnSession?: boolean
  },
): Promise<SoftDeleteMessageResult> => {
  const existing = await prisma.message.findFirst({
    where: { id: input.messageId, threadId: input.threadId },
    select: { id: true, userId: true, role: true, metadata: true, deletedAt: true, requiresConfirmation: true,
      agentId: true, rootMessageId: true,
      thread: { select: { channel: { select: {
        id: true, organizationId: true, projectId: true, teamId: true,
        type: true, systemChannelType: true,
        adminOnlyPosting: true, organization: { select: { externalOrgId: true } },
        team: { select: { externalTeamId: true } },
      } } } },
    },
  })
  if (!existing || existing.deletedAt) {
    return { kind: 'not_found' }
  }
  // Only the author deletes a message. Nobody else — a fellow channel member,
  // an organisation owner or admin, a team role — may remove what somebody
  // else said (`docs/standards/team-model.md` → "Who may change a project or a
  // channel"). The one exception: a person's own ticket work card in their
  // agent DM (`ownDirectRoomTicketCard`).
  if (isAccessNotice(existing)) return { kind: 'forbidden' }
  const ownCard = existing.userId === input.userId ? null : await ownDirectRoomTicketCard(prisma, existing, input)
  if (existing.userId !== input.userId && !ownCard) return { kind: 'forbidden' }
  if (existing.thread.channel.adminOnlyPosting && !(await canAdminPostInChannel(
    prisma, existing.thread.channel, input.userId, input.actorContext,
  ))) return { kind: 'forbidden' }

  const message = await prisma.$transaction(async (tx) => {
    // Deleting a card mutes its work's news there, so it takes the card's lock first, as every writer of the
    // card and its news does (`lockTicketWorkCard`, before any row): news commits wholly before the deletion
    // or finds the card deleted, and nothing lands under it after.
    // Under that lock the card is read again: a delete that raced this one and committed first finds it
    // deleted here, and answers not_found before writing anything.
    if (ownCard) {
      await lockTicketWorkCard(tx, ownCard.card.workId)
      const live = await tx.message.count({ where: { id: input.messageId, deletedAt: null } })
      if (live === 0) return null
    }
    if (existing.requiresConfirmation) {
      // Lock the outstanding receipts before the message. The reminder worker
      // takes the same order, so a send and cancellation have one winner.
      await tx.announcementDelivery.updateMany({
        where: { messageId: input.messageId, acknowledgedAt: null,
          reminderMessageId: null },
        data: { reminderError: 'Announcement removed' },
      })
    }
    const deleted = await tx.message.update({
      where: { id: input.messageId },
      // Blank the content for privacy; the row remains so the UI can render a
      // tombstone and pagination keysets stay stable.
      data: { deletedAt: new Date(), content: '' },
      include: messageInclude,
    })
    if (existing.rootMessageId) {
      await tx.message.update({
        where: { id: existing.rootMessageId },
        data: { updatedAt: new Date() },
      })
    }
    if (existing.role === 'assistant') await tx.messageCardText.deleteMany({ where: { messageId: input.messageId } })
    if (existing.requiresConfirmation && input.actorContext) {
      await writeAuditEntryInTransaction(tx, {
        organizationId: existing.thread.channel.organizationId,
        projectId: existing.thread.channel.projectId,
        teamId: existing.thread.channel.teamId,
        channelId: existing.thread.channel.id,
        actorType: 'user', actorId: input.userId,
        action: 'announcement.cancelled', resourceType: 'announcement',
        resourceId: input.messageId, outcome: 'success',
        requestId: input.actorContext.actionContext.requestId,
      })
    }
    // The one message somebody other than its author deletes leaves its record.
    if (ownCard) {
      await writeAuditEntryInTransaction(tx, {
        organizationId: existing.thread.channel.organizationId,
        projectId: existing.thread.channel.projectId,
        teamId: ownCard.teamId,
        channelId: existing.thread.channel.id,
        actorType: 'user', actorId: input.userId,
        action: 'ticket_work.card_deleted', resourceType: 'ticket_work',
        resourceId: ownCard.card.workId, outcome: 'success',
        metadata: { messageId: input.messageId, taskId: ownCard.card.taskId },
        requestId: ownCard.actor.actionContext.requestId,
      })
    }
    return deleted
  })
  return message ? { kind: 'deleted', message } : { kind: 'not_found' }
}
