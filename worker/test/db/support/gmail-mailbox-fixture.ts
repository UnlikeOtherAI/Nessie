import type { PrismaClient } from '@prisma/client'

/** Seed the account and owner grant that the Gmail tool rechecks after a provider read. */
export const seedGrantedGmailMailbox = async (
  prisma: PrismaClient,
  scope: { agentId: string; organizationId: string; ownerUserId: string; teamId: string },
  grantedScopes = ['https://www.googleapis.com/auth/gmail.readonly'],
) => {
  const connection = await prisma.commsConnection.create({
    data: {
      organizationId: scope.organizationId,
      ownerUserId: scope.ownerUserId,
      teamId: scope.teamId,
      provider: 'google',
      externalTenantId: 'google',
      externalUserId: `owner-${scope.ownerUserId}@example.test`,
      grantedScopes,
    },
  })
  await prisma.operationReceipt.create({
    data: {
      scopeKind: 'gmail_mailbox_agent_access',
      scopeId: connection.id,
      operationKey: scope.agentId,
      inputHash: scope.ownerUserId,
      payload: {},
    },
  })
  return connection
}
