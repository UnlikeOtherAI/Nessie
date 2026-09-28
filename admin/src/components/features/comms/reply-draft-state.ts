import type { CommsReplyInput } from '../../../facades/comms/hooks'

export type ReplyDelivery = 'pending' | 'dispatching' | 'sent' | 'delivery_unknown' | 'failed'
export type ReplyDraft = {
  body: string
  idempotencyKey: string
  submitted: (CommsReplyInput & { deliveryState: ReplyDelivery | null }) | null
}

export const emptyReplyDraft = (): ReplyDraft => ({
  body: '', idempotencyKey: crypto.randomUUID(), submitted: null,
})

export const beginReply = (draft: ReplyDraft, input: Omit<CommsReplyInput, 'idempotencyKey'>): ReplyDraft => ({
  ...draft,
  submitted: { ...input, idempotencyKey: draft.idempotencyKey, deliveryState: null },
})

export const settleReply = (draft: ReplyDraft, deliveryState: ReplyDelivery): ReplyDraft =>
  draft.submitted ? {
    ...draft,
    submitted: { ...draft.submitted, deliveryState },
  } : draft

export const replyRequest = (submitted: NonNullable<ReplyDraft['submitted']>): CommsReplyInput => {
  return {
    body: submitted.body,
    expectedRevision: submitted.expectedRevision,
    expectedSendFenceRevision: submitted.expectedSendFenceRevision,
    streamId: submitted.streamId,
    inReplyToMessageId: submitted.inReplyToMessageId,
    idempotencyKey: submitted.idempotencyKey,
  }
}

/** A failed request is terminal; retry is a deliberate new send with a new key. */
export const retryFailedReply = (draft: ReplyDraft): ReplyDraft =>
  draft.submitted?.deliveryState === 'failed'
    ? { body: draft.body, idempotencyKey: crypto.randomUUID(), submitted: null }
    : draft

/** A known pre-send conflict never claimed the key; preserve words and choose a fresh context. */
export const resetRejectedReply = (draft: ReplyDraft): ReplyDraft => ({
  body: draft.body, idempotencyKey: crypto.randomUUID(), submitted: null,
})
