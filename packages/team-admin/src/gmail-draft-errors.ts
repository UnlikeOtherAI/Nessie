import { CommsCredentialCoordinatorError } from './comms-credential-coordinator.js'
import { answersReplay } from './draft-delivery.js'
import { toRecord, type GmailDraftActionRecord } from './gmail-draft-record.js'

/** Gmail draft refusals, and the one replay rule an idempotency key follows. */
export type GmailDraftErrorCode =
  | 'GOOGLE_NOT_CONNECTED'
  | 'SCOPE_MISSING'
  | 'CAPABILITY_BLOCKED'
  | 'MAILBOX_AGENT_NOT_ALLOWED'
  | 'NEEDS_REAUTHORIZATION'
  | 'AMBIGUOUS_ACCOUNT'
  | 'DRAFT_NOT_FOUND'
  | 'DRAFT_CHANGED'
  | 'INVALID_MESSAGE'
  | 'DRAFT_NOT_SENDABLE'
  | 'DELIVERY_UNKNOWN'
  | 'PROVIDER_FAILED'
export class GmailDraftError extends Error {
  readonly code: GmailDraftErrorCode

  constructor(code: GmailDraftErrorCode, detail?: string, options?: ErrorOptions) {
    super(`[gmail-draft] ${code.toLowerCase().replaceAll('_', ' ')}${detail ? `: ${detail}` : ''}`, options)
    this.name = 'GmailDraftError'
    this.code = code
  }
}
export const mapCredentialError = (error: unknown): never => {
  if (error instanceof CommsCredentialCoordinatorError) {
    if (error.code === 'CONNECTION_NOT_FOUND' || error.code === 'CREDENTIAL_MISSING') {
      throw new GmailDraftError('GOOGLE_NOT_CONNECTED')
    }
    throw new GmailDraftError(error.code as GmailDraftErrorCode)
  }
  throw error
}
export const knownDraftReplay = (
  known: {
    connectionId: string
    contentFingerprint: string
    id: string
    ownerUserId: string
    providerDraftId: string | null
    providerThreadId: string | null
    revision: number
    sendAfter: Date | null
    state: string
  },
  fingerprint: string,
  replaySend?: boolean,
): GmailDraftActionRecord => {
  if (known.contentFingerprint !== fingerprint) throw new GmailDraftError('DRAFT_CHANGED')
  if (answersReplay(known, replaySend)) return toRecord(known)
  throw new GmailDraftError('DELIVERY_UNKNOWN')
}
