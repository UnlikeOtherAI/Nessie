import type { Prisma } from '@prisma/client'
import type { IMessageInboxTarget } from '@nessie/executor-manage'
import {
  ensureIMessageClientsChannelInTransaction,
  storeIMessagesInClientsInTransaction,
  storePersonalIMessagesInTransaction,
  type StoredClientsIMessage,
  type StoredPersonalIMessage,
} from '@nessie/team-admin'

/** What one delivery stored, by where it went (docs/standards/imessage.md). */
export type StoredIMessage =
  | ({ kind: 'assistant' } & StoredPersonalIMessage)
  | ({ kind: 'clients'; ownerUserId: string } & StoredClientsIMessage)

/**
 * A batch from the owner's Mac, where its mode puts it: the owner-only Clients
 * channel (made now if Clients mode was switched on before the Mac reported an
 * address), or the owner's Personal Assistant home. A changed mode moves only
 * new messages; history stays where it is.
 */
export const storeIMessagesByMode = async (
  tx: Prisma.TransactionClient, target: IMessageInboxTarget,
): Promise<StoredIMessage[]> => {
  if (target.mode === 'assistant') {
    return (await storePersonalIMessagesInTransaction(tx, target)).map((saved) => ({ kind: 'assistant', ...saved }))
  }
  const endpointId = await ensureIMessageClientsChannelInTransaction(tx, target)
  if (endpointId !== target.commsEndpointId) {
    await tx.executorIMessage.update({
      where: { executorId: target.executorId }, data: { commsEndpointId: endpointId },
    })
  }
  const saved = await storeIMessagesInClientsInTransaction(tx, {
    endpointId, organizationId: target.organizationId, ownerUserId: target.ownerUserId, messages: target.messages,
  })
  return saved.map((entry) => ({ kind: 'clients', ownerUserId: target.ownerUserId, ...entry }))
}
