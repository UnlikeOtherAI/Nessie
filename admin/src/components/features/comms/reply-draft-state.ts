import type { CommsReplyInput } from '../../../facades/comms/hooks'
import type { StagedAttachment } from '../channels/useComposerAttachments'
import { CommsEmailDraftSchema, type CommsEmailDraft } from '@nessie/schemas'
import { z } from 'zod'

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

// A generated reply starts nonempty, but a person may clear it while editing.
const editableEmailSchema = CommsEmailDraftSchema.extend({ body: z.string().max(100_000) })

export const reviveReplyDraft = (value: unknown): ReplyDraft | null => {
  if (typeof value !== 'object' || value === null
    || !('body' in value) || typeof value.body !== 'string'
    || !('idempotencyKey' in value) || typeof value.idempotencyKey !== 'string'
    || !('submitted' in value)) return null
  const email = editableEmailSchema.safeParse('aiEmail' in value ? value.aiEmail : undefined)
  return { ...value as ReplyDraft, aiEmail: email.success ? email.data : undefined }
}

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
    ...(submitted.translationSource ? { translationSource: submitted.translationSource } : {}),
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
