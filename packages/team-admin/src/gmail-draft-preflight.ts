import {
  MimeBuildError,
  appendDraftAttachments,
  attachmentFingerprint,
  type GmailDraftContent,
  prepareGmailDraft,
  type OutboundMessage,
  type PreparedGmailDraft,
} from '@nessie/comms-google'

import { GmailDraftError } from './gmail-drafts.js'

export const prepareGmailDraftUpdate = (
  input: OutboundMessage, live: GmailDraftContent, threadId?: string, retained?: string[],
) => {
  const existing = live.attachmentContents ?? []
  if (retained?.some((fingerprint) => !existing.some((file) => attachmentFingerprint(file) === fingerprint))) {
    throw new GmailDraftError('DRAFT_CHANGED')
  }
  const selected = retained ? existing.filter((file) => retained.includes(attachmentFingerprint(file))) : existing
  const message = { ...input,
    // A rich edit keeps the pictures its HTML already shows.
    ...(input.html !== undefined && !input.inlineImages && live.inlineImages
      ? { inlineImages: live.inlineImages } : {}),
    attachments: appendDraftAttachments(selected, input.attachments),
    ...(live.inReplyTo ? { inReplyTo: live.inReplyTo } : {}),
    ...(live.references.length > 0 ? { references: live.references } : {}),
  }
  return { message, prepared: preflightGmailDraft(message, threadId) }
}

/** Convert deterministic local MIME failures into a stable, non-sensitive remedy. */
export const preflightGmailDraft = (
  message: OutboundMessage,
  threadId?: string,
): PreparedGmailDraft => {
  try {
    return prepareGmailDraft(message, threadId)
  } catch (error) {
    if (error instanceof MimeBuildError) {
      throw new GmailDraftError('INVALID_MESSAGE', 'email contents are invalid')
    }
    throw error
  }
}
