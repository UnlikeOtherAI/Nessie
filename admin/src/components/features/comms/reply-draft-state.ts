import type { CommsReplyInput } from '../../../facades/comms/hooks'
import type { StagedAttachment } from '../channels/useComposerAttachments'
import type { CommsEmailDraft } from '@nessie/schemas'

export type ReplyDelivery = 'pending' | 'dispatching' | 'sent' | 'delivery_unknown' | 'failed'
export type ReplyDraft = {
  body: string
  idempotencyKey: string
  submitted: (CommsReplyInput & { deliveryState: ReplyDelivery | null }) | null
  /** Finished uploads staged for the reply; absent on a draft saved before files could be sent. */
  attachments?: StagedAttachment[]
  aiEmail?: CommsEmailDraft
}

export const emptyReplyDraft = (): ReplyDraft => ({
  body: '', idempotencyKey: crypto.randomUUID(), submitted: null, attachments: [],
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
    attachmentIds: submitted.attachmentIds ?? [],
  }
}

/** A failed request is terminal; retry is a deliberate new send with a new key. */
export const retryFailedReply = (draft: ReplyDraft): ReplyDraft =>
  draft.submitted?.deliveryState === 'failed'
    ? { body: draft.body, idempotencyKey: crypto.randomUUID(), submitted: null, attachments: draft.attachments }
    : draft

/** A known pre-send conflict never claimed the key; preserve words and choose a fresh context. */
export const resetRejectedReply = (draft: ReplyDraft): ReplyDraft => ({
  body: draft.body, idempotencyKey: crypto.randomUUID(), submitted: null, attachments: draft.attachments,
})
