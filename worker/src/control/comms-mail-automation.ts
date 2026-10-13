import { resolveConnector } from '@nessie/comms-connect'
import { loadCommsSyncCredential } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { resolveWorkerAtRestKeyRing } from '../at-rest-key-ring.js'

/** Current provider placement, after the caller's owner/tenant authorization.
 * This is content-free and restricted to unattended native arrivals. Explicit
 * user reads/searches retain their ordinary provider mailbox semantics. */
export const isNativeMailArrivalEligible = async (
  prisma: PrismaClient,
  payload: Record<string, unknown>,
): Promise<boolean> => {
  if (payload['source'] === 'mailbox') return true // Private IMAP watches only INBOX.
  const connectionId = payload['connectionId']
  const messageId = payload['messageId']
  if (typeof connectionId !== 'string' || typeof messageId !== 'string' || !messageId) return false
  const credential = await loadCommsSyncCredential(prisma, {
    connectionId, encryptionSecret: resolveWorkerAtRestKeyRing(),
  })
  if (credential.provider !== 'google' && credential.provider !== 'microsoft') return false
  const check = resolveConnector(credential.provider).isMailAutomationEligible
  return check ? check(credential, messageId) : false
}

