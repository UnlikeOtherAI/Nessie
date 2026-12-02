import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, MailboxConnectionRecord, UpdateMailboxConnectionBody } from '@nessie/schemas'
import { updateMailboxConnection, type MailboxActingMember } from '@nessie/team-admin'

import { emitAuditEvent } from './audit.js'

/**
 * Edit a connected mailbox for the person acting: the one function behind the
 * account page's Edit, the Clients channel's Edit and the MCP tool, so a
 * program's edit is proved, saved and audited exactly as a person's is.
 */
export const editMailboxConnection = async (
  deps: { prisma: PrismaClient; encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput },
  actorContext: AuthorizedActionContext,
  actor: MailboxActingMember,
  connectionId: string,
  changes: UpdateMailboxConnectionBody,
): Promise<MailboxConnectionRecord> => {
  const connection = await updateMailboxConnection(deps.prisma, {
    ...changes,
    actor,
    connectionId,
    organizationId: actorContext.tenant.organizationId,
  }, { encryptionSecret: deps.encryptionKeyRing })
  await emitAuditEvent(deps.prisma, {
    action: 'mailbox.connection.updated',
    actorContext,
    // Which fields changed; never a value, and never the password.
    metadata: { address: connection.address, changed: Object.keys(changes).sort() },
    outcome: 'success',
    resourceId: connection.id,
    resourceType: 'mailbox_connection',
  })
  return connection
}
