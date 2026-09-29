import type { Prisma, PrismaClient } from '@prisma/client'
import type { MetaCommentEvent } from '@nessie/comms-meta'
import { SOCIAL_PAGE_COMMENT_EVENT } from '@nessie/schemas'
import { importCommsMetaComments, type CommsMetaCommentArrival } from '@nessie/team-admin'

import { fireInternalEvent, type InternalEventFireOutcome } from './internal-event-fire.js'
import { socialPostThreadTitle } from './social-page-comment-event.js'

/*
 * The comment half of a Meta webhook delivery
 * (docs/plans/2026-09-28-comms/event-triggers.md §8): each account's comments
 * stored through `importCommsMetaComments`, and a customer's new comment
 * firing `social.page_comment` inside the transaction that stored it — the
 * comment and its wake commit together, and a failure rolls both back for the
 * queue's retry. The delivery carries ids only.
 */

/** One new customer comment, fired as the catalogue event: subject the post, one delivery per comment. */
export const fireSocialPageComment = (
  tx: Prisma.TransactionClient,
  arrival: CommsMetaCommentArrival,
): Promise<InternalEventFireOutcome> => fireInternalEvent(tx, {
  event: SOCIAL_PAGE_COMMENT_EVENT.name,
  organizationId: arrival.organizationId,
  scope: { kind: 'comms_endpoint', ref: arrival.endpointId },
  subject: { key: arrival.postId, label: socialPostThreadTitle(arrival) },
  dedupeKey: arrival.commentId,
  payload: {
    endpointId: arrival.endpointId,
    provider: arrival.provider,
    postId: arrival.postId,
    commentId: arrival.commentId,
    parentCommentId: arrival.parentCommentId,
    permalink: arrival.permalink,
  },
  summary: { endpointId: arrival.endpointId, postId: arrival.postId, commentId: arrival.commentId, verb: 'add' },
})

/**
 * Every account's comments in one delivery, grouped by account. An account
 * nobody connected here is skipped, as its messages are.
 */
export const importCommsMetaCommentEvents = async (
  prisma: PrismaClient,
  events: readonly MetaCommentEvent[],
): Promise<void> => {
  const groups = new Map<string, MetaCommentEvent[]>()
  for (const event of events) {
    const key = `${event.provider}:${event.accountId}`
    groups.set(key, [...(groups.get(key) ?? []), event])
  }
  for (const group of groups.values()) {
    const { provider, accountId } = group[0]!
    // One live endpoint per account per deployment: the single-owner index.
    const endpoint = await prisma.commsEndpoint.findFirst({
      where: {
        provider,
        externalAccountId: accountId,
        status: { not: 'disconnected' },
        metaPageConnection: { status: 'active' },
      },
      select: { id: true },
    })
    if (!endpoint) continue
    await importCommsMetaComments(prisma, {
      endpointId: endpoint.id,
      events: group,
      onEligibleComment: async (tx, arrival) => {
        await fireSocialPageComment(tx, arrival)
      },
    })
  }
}
