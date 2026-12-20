import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, CommsConversationPatchInputSchema } from '@nessie/schemas'
import { appendCommsConversationNote, lockClientsEmailTakeover } from '@nessie/team-admin'
import type { z } from 'zod'
import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'

import { eligibleCommsResponders, loadCommsConversationAccess } from './access.js'
import { routeCommsRespondersByLanguage } from './language-routing.js'

/**
 * A person's changes to a Clients conversation: a note, taking it, and its
 * topic, state or assignee. One implementation for the routes the inbox calls
 * and the tools a program lent the person's account calls, so neither can
 * change a conversation by a different rule.
 */

export class CommsConversationChangeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const notFound = () => new CommsConversationChangeError(404, 'NOT_FOUND', 'Conversation not found')
const changed = () => new CommsConversationChangeError(409, 'CONVERSATION_CHANGED', 'The conversation changed; reload it')

type ConversationStreams = { stream: { endpoint: { teamId: string }; endpointId: string; identityId: string | null } }[]

/** Of the given people, those this conversation's client may be routed to by language. */
const routeByLanguage = async (prisma: PrismaClient, streams: ConversationStreams, users: { id: string }[]) => {
  const teamIds = [...new Set(streams.map(({ stream }) => stream.endpoint.teamId))]
  return teamIds.length === 1 ? routeCommsRespondersByLanguage(prisma, {
    users,
    teamId: teamIds[0]!,
    identityIds: streams.flatMap(({ stream }) => stream.identityId ? [stream.identityId] : []),
  }) : []
}

export const addCommsConversationNote = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
  body: string,
  clientRequestId?: string,
): Promise<{ id: string }> => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access?.permissions.canNote) throw notFound()
  const authorUserId = actor.actor.actorId
  try {
    const note = await prisma.$transaction((tx) => appendCommsConversationNote(tx, {
      conversationId, body, authorUserId, ...(clientRequestId ? { clientRequestId } : {}),
    }))
    return { id: note.id }
  } catch (error) {
    // The unique message key serializes simultaneous retries. The losing
    // transaction has rolled back before we read the winning receipt.
    if (!clientRequestId || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    const receipt = await prisma.commsMessage.findFirst({
      where: { clientRequestId, conversationId, authorUserId, kind: 'note', body },
      select: { id: true },
    })
    if (!receipt) throw new CommsConversationChangeError(409, 'NOTE_KEY_REUSED', 'This note request changed')
    return receipt
  }
}

export const claimCommsConversation = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
  expectedRevision: number,
): Promise<{ revision: number }> => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access?.permissions.canClaim) throw notFound()
  const claimEligible = await routeByLanguage(prisma, access.conversation.streams, [{ id: actor.actor.actorId }])
  if (claimEligible.length === 0) {
    throw new CommsConversationChangeError(409, 'ASSIGNEE_LANGUAGE_REQUIRED',
      'This client requires an operator who speaks one of their languages.')
  }
  const claimed = await prisma.$transaction(async (tx) => {
    await lockClientsEmailTakeover(tx, conversationId)
    const updated = await tx.commsConversation.updateMany({
      where: {
        id: conversationId,
        organizationId: actor.tenant.organizationId,
        revision: expectedRevision,
        OR: [{ assignedUserId: null }, { assignedUserId: actor.actor.actorId }],
      },
      data: {
        assignedUserId: actor.actor.actorId,
        replyOwnerAgentId: null,
        // Taking over is a person's pause: the channel's agent stops, and
        // any words it left when it asked for help are answered by this.
        automationPausedAt: new Date(),
        automationPausedReason: 'person',
        automationPausedDetail: null,
        revision: { increment: 1 },
        sendFenceRevision: { increment: 1 },
      },
    })
    if (updated.count !== 1) return false
    await tx.commsActivity.create({
      data: {
        organizationId: actor.tenant.organizationId,
        conversationId,
        actorUserId: actor.actor.actorId,
        kind: 'claimed',
        detail: { fromUserId: access.conversation.assignedUserId,
          toUserId: actor.actor.actorId },
      },
    })
    return true
  })
  if (!claimed) throw changed()
  return { revision: expectedRevision + 1 }
}

export const updateCommsConversation = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
  input: z.infer<typeof CommsConversationPatchInputSchema>,
  directory?: UoaIdentityDirectory,
): Promise<{ revision: number }> => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access?.permissions.canUpdateState) throw notFound()
  if (input.assignedUserId !== undefined && !access.permissions.canAssign) {
    throw new CommsConversationChangeError(403, 'ASSIGNMENT_FORBIDDEN',
      'Manager access is required to assign this conversation')
  }
  if (input.state === 'needs_routing' || input.state === 'snoozed'
    || input.state === 'closed_inactivity') {
    throw new CommsConversationChangeError(409, 'STATE_REQUIRES_WORKFLOW', 'Use the dedicated workflow for this state')
  }
  if (input.state === 'resolved' && access.conversation.oldestNeedsReplyAt) {
    throw new CommsConversationChangeError(409, 'REPLY_REQUIRED', 'Handle the outstanding customer reply first')
  }
  if (input.state === 'waiting_on_customer' && access.conversation.oldestNeedsReplyAt) {
    throw new CommsConversationChangeError(409, 'REPLY_REQUIRED', 'A customer reply is still outstanding')
  }
  if (input.state === 'needs_reply' && !access.conversation.oldestNeedsReplyAt) {
    throw new CommsConversationChangeError(409, 'NO_REPLY_OBLIGATION', 'No customer reply is outstanding')
  }
  if (input.assignedUserId) {
    const teamIds = access.conversation.streams.map((link) => link.stream.endpoint.teamId)
    const endpointIds = access.conversation.streams.map((link) => link.stream.endpointId)
    const eligible = await eligibleCommsResponders(prisma, actor, teamIds, endpointIds, directory)
    const routed = await routeByLanguage(prisma, access.conversation.streams, eligible)
    if (!routed.some((user) => user.id === input.assignedUserId)) {
      throw new CommsConversationChangeError(409, 'ASSIGNEE_NOT_ELIGIBLE', 'Assignee cannot access this conversation')
    }
  }
  const updated = await prisma.$transaction(async (tx) => {
    if (input.assignedUserId !== undefined) await lockClientsEmailTakeover(tx, conversationId)
    const result = await tx.commsConversation.updateMany({
      where: {
        id: conversationId,
        organizationId: actor.tenant.organizationId,
        revision: input.expectedRevision,
      },
      data: {
        ...(input.topic !== undefined ? { topic: input.topic } : {}),
        ...(input.state !== undefined ? { state: input.state } : {}),
        ...(input.assignedUserId !== undefined ? {
          assignedUserId: input.assignedUserId,
          replyOwnerAgentId: null,
          previousAssignedUserId: access.conversation.assignedUserId,
          automationPausedAt: new Date(),
          automationPausedReason: 'person',
          automationPausedDetail: null,
        } : {}),
        revision: { increment: 1 },
        sendFenceRevision: { increment: 1 },
      },
    })
    if (result.count !== 1) return false
    if (input.assignedUserId !== undefined) {
      await tx.commsActivity.create({
        data: {
          organizationId: actor.tenant.organizationId,
          conversationId,
          actorUserId: actor.actor.actorId,
          kind: 'assigned',
          detail: { fromUserId: access.conversation.assignedUserId,
            toUserId: input.assignedUserId },
        },
      })
    }
    if (input.state !== undefined) {
      await tx.commsActivity.create({
        data: {
          organizationId: actor.tenant.organizationId,
          conversationId,
          actorUserId: actor.actor.actorId,
          kind: 'state_changed',
          detail: { from: access.conversation.state, to: input.state },
        },
      })
    }
    return true
  })
  if (!updated) throw changed()
  return { revision: input.expectedRevision + 1 }
}
