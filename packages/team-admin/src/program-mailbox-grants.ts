import type { Prisma } from '@prisma/client'

/**
 * Remove every connected program's mailbox grant and staged selection on one
 * source, inside the transaction that transfers or disconnects it.
 *
 * The source's generation change already stops those grants
 * (`api/src/services/mcp-agent/mailbox-grants.ts`); deleting them keeps each
 * program's detail truthful and leaves nothing for a later revision to match.
 */
export const deleteProgramMailboxGrants = async (
  tx: Pick<Prisma.TransactionClient, 'agentAccessCredentialMailbox' | 'agentAuthorizationMailbox'>,
  source: { commsConnectionId: string } | { mailboxConnectionId: string },
): Promise<void> => {
  await tx.agentAccessCredentialMailbox.deleteMany({ where: source })
  await tx.agentAuthorizationMailbox.deleteMany({ where: source })
}
