import type { Prisma } from '@prisma/client'
import type { CommsContactJobOrigin } from '@nessie/schemas'
import type { listConnectedMailThreads, readConnectedMailConversation } from './connected-mail.js'
import type { CommsAgentArrival } from './comms-meta-intake.js'

export class CommsMailboxReadAuthorizationError extends Error {
  constructor() {
    super('COMMS_MONITOR_REAUTHORIZATION_REQUIRED')
  }
}

export class CommsMailboxReadUnavailableError extends Error {
  constructor() {
    super('COMMS_MONITOR_AUTHORIZATION_UNAVAILABLE')
  }
}

export class CommsMailboxSyncInProgressError extends Error {
  constructor() {
    super('COMMS_ENDPOINT_SYNC_IN_PROGRESS')
  }
}

export class CommsMailboxSyncClaimLostError extends Error {
  constructor() {
    super('COMMS_ENDPOINT_SYNC_CLAIM_LOST')
  }
}

export type MailDeps = {
  encryptionSecret: Parameters<typeof listConnectedMailThreads>[3]['encryptionSecret']
  threadTokenSecret?: string
  listThreads?: typeof listConnectedMailThreads
  readThread?: typeof readConnectedMailConversation
  onEligibleInbound?: (tx: Prisma.TransactionClient, arrival: CommsAgentArrival,
    authority?: 'allowed' | 'denied' | 'unavailable' | null) => Promise<void>
  /** Prepare after provider reads; consume at transaction entry and recheck under the endpoint lock. */
  prepareEligibleInbound?: () => Promise<
    | { consume(tx: Prisma.TransactionClient): Promise<'allowed' | 'denied' | 'unavailable' | null>
        recheck(tx: Prisma.TransactionClient): Promise<'allowed' | 'denied' | 'unavailable' | null> }
    | null
  >
  authorizeRead: () => Promise<'allowed' | 'denied' | 'unavailable'>
  /**
   * What a new sender name's projection needs (contact-identities/
   * suggestions.md §6.2), from a caller that has it: its embedding model and
   * the origin of a sync a person started. A sweep has neither.
   */
  contactNames?: { embeddingModel: string | null; origin?: CommsContactJobOrigin | undefined }
}

export const assertReadAuthorized = async (deps: MailDeps): Promise<void> => {
  const decision = await deps.authorizeRead()
  if (decision === 'denied') throw new CommsMailboxReadAuthorizationError()
  if (decision === 'unavailable') throw new CommsMailboxReadUnavailableError()
}
