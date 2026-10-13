import { resolveConnector, type MailAutomationPlacement } from '@nessie/comms-connect'
import { QueueRetryAfterError } from '@nessie/runtime'
import { loadCommsSyncCredential } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { resolveWorkerAtRestKeyRing } from '../at-rest-key-ring.js'

/** Current provider placement, after the caller's owner/tenant authorization.
 * This is content-free and restricted to unattended native arrivals. Explicit
 * user reads/searches retain their ordinary provider mailbox semantics. */
export const readNativeMailArrivalPlacement = async (
  prisma: PrismaClient,
  payload: Record<string, unknown>,
): Promise<MailAutomationPlacement | null> => {
  const connectionId = payload['connectionId']
  const messageId = payload['messageId']
  if (typeof connectionId !== 'string' || typeof messageId !== 'string' || !messageId) return null
  try {
    const credential = await loadCommsSyncCredential(prisma, {
      connectionId, encryptionSecret: resolveWorkerAtRestKeyRing(),
    })
    if (credential.provider !== 'google' && credential.provider !== 'microsoft') return null
    const connector = resolveConnector(credential.provider)
    return connector.readMailAutomationPlacement
      ? await connector.readMailAutomationPlacement(credential, messageId) : null
  } catch (error) {
    if (error instanceof TypeError || (typeof error === 'object' && error !== null
      && 'retryable' in error && error.retryable === true)) {
      throw new QueueRetryAfterError('Mail placement temporarily unavailable', 60_000, { cause: error })
    }
    throw error
  }
}

export const isNativeMailArrivalEligible = async (prisma: PrismaClient, payload: Record<string, unknown>) => {
  if (payload['source'] === 'mailbox') return true // Private IMAP watches only INBOX.
  const placement = await readNativeMailArrivalPlacement(prisma, payload)
  return placement !== null && !placement.automationExcluded
}

