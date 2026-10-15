import type { PrismaClient } from '@prisma/client'
import { readMailboxStatus, type MailboxStatus } from '@nessie/agent-mail'
import { MailboxConnectionError } from './mailbox-connections.js'
import { MailboxFolderBaselinesSchema } from './mailbox-folder-baselines.js'
import { mailboxDialOptions, mailboxEndpointsFor, type MailboxConnectionRow } from './mailbox-connection-endpoints.js'
import type { MailAutomationDependencies } from './mail-automation-settings.js'

/** Fence metadata preparation against transfer, reconnection and account scope changes. */
export const capturedMailAutomationMailboxWhere = (connection: MailboxConnectionRow) => ({
  id: connection.id, organizationId: connection.organizationId, ownerUserId: connection.ownerUserId,
  teamId: connection.teamId, ownershipRevision: connection.ownershipRevision, status: connection.status,
  username: connection.username, imapHost: connection.imapHost, imapPort: connection.imapPort,
  imapSecurity: connection.imapSecurity, lastVerifiedAt: connection.lastVerifiedAt,
})

const requireCurrent = async (prisma: PrismaClient, connection: MailboxConnectionRow): Promise<void> => {
  if (!await prisma.mailboxConnection.findFirst({ where: capturedMailAutomationMailboxWhere(connection),
    select: { id: true } })) throw new MailboxConnectionError('connection_not_found', 'That mailbox is no longer available.')
}

/** Capture only provider STATUS, establishing missing folders before enabling their route. */
export const prepareMailAutomationFolderBaselines = async (
  deps: Pick<MailAutomationDependencies, 'prisma' | 'encryptionKeyRing'>, connection: MailboxConnectionRow,
  folders: Array<{ id: string }>, readStatus: typeof readMailboxStatus = readMailboxStatus,
): Promise<Record<string, MailboxStatus>> => {
  const parsed = MailboxFolderBaselinesSchema.safeParse(connection.mailFolderStatus)
  const stored = parsed.success ? parsed.data : {}
  const missing = folders.filter(({ id }) => id.toUpperCase() !== 'INBOX'
    && stored[id]?.ownershipRevision !== connection.ownershipRevision)
  if (!missing.length) return {}
  const beforeRead = () => requireCurrent(deps.prisma, connection)
  await beforeRead()
  const endpoints = await mailboxEndpointsFor(deps.prisma, connection, deps.encryptionKeyRing)
  const prepared: Record<string, MailboxStatus> = {}
  for (const folder of missing) prepared[folder.id] = await readStatus(endpoints, mailboxDialOptions(), {
    folder: folder.id, beforeRead,
  })
  await beforeRead()
  return prepared
}
