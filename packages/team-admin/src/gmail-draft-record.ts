import type { OutboundMessage } from '@nessie/comms-google'
import type { GmailDraftSignatureAuthor } from './gmail-draft-signature.js'

export type ComposeDraftInput = {
  gmailAgentId?: string
  organizationId: string
  /** The team the draft is made in: only an account connected in it is used. */
  teamId: string
  userId: string
  connectionId?: string
  /** `format: 'rich'` reads `html` (or else `body`) as HTML the person formatted. */
  message: OutboundMessage & { format?: 'plain' | 'rich' }
  providerThreadId?: string
  idempotencyKey?: string
  /** The draft exists only to be sent: see `answersReplay`. */
  replaySend?: boolean
  /** Explicit human file selection; omitted by agent edits, which retain existing files. */
  retainedAttachmentFingerprints?: string[]
  /** New drafts only: who the company signature names (default: the person, by the account's switch). */
  signatureAuthor?: GmailDraftSignatureAuthor
}

export type GmailDraftActionRecord = {
  id: string
  providerDraftId: string | null
  revision: number
  state: 'creating' | 'draft' | 'updating' | 'update_unknown' | 'sending' | 'dispatching' | 'delivery_unknown' | 'sent' | 'discarded'
  contentFingerprint: string
  connectionId: string
  ownerUserId: string
  sendAfter: Date | null
}

export const toRecord = (row: {
  id: string
  providerDraftId: string | null
  revision: number
  state: string
  contentFingerprint: string
  connectionId: string
  ownerUserId: string
  sendAfter: Date | null
}): GmailDraftActionRecord => ({
  id: row.id,
  providerDraftId: row.providerDraftId,
  revision: row.revision,
  state: row.state as GmailDraftActionRecord['state'],
  contentFingerprint: row.contentFingerprint,
  connectionId: row.connectionId,
  ownerUserId: row.ownerUserId,
  sendAfter: row.sendAfter,
})

export type SendDraftInput = {
  gmailAgentId?: string
  organizationId: string
  /** The team the send is made in; an existing draft is held to its account's team. */
  teamId?: string
  userId: string
  draftActionId: string
  connectionId?: string
  expectedFingerprint?: string
  holdMs?: number
  /** Server-only agent receipt recheck; human routes do not supply this callback. */
  authorizeAgentSend?: () => Promise<boolean>
}

export type SendDraftResult =
  | { status: 'held'; sendAfter: Date; action: GmailDraftActionRecord }
  | { status: 'sent'; sentMessageId: string; action: GmailDraftActionRecord }
