import {
  MimeBuildError,
  appendDraftAttachments,
  type GmailDraftContent,
  prepareGmailDraft,
  type OutboundMessage,
  type PreparedGmailDraft,
} from '@nessie/comms-google'

import { GmailDraftError } from './gmail-drafts.js'

export const prepareGmailDraftUpdate = (input: OutboundMessage, live: GmailDraftContent, threadId?: string) => {
  const message = { ...input,
    attachments: appendDraftAttachments(live.attachmentContents ?? [], input.attachments),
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
