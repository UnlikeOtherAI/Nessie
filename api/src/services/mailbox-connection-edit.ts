import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, MailboxConnectionRecord, UpdateMailboxConnectionBody } from '@nessie/schemas'
import { updateMailboxConnection, type MailboxActingMember } from '@nessie/team-admin'

import { emitAuditEvent } from './audit.js'
import { createRateLimiter, type RateLimiter } from './rate-limit.js'

/**
 * Edit a connected mailbox for the person acting: the one function behind the
 * account page's Edit, the Clients channel's Edit and the MCP tool, so a
 * program's edit is proved, saved and audited exactly as a person's is.
 */
export const editMailboxConnection = async (
  deps: { prisma: PrismaClient; encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput;
    rateLimiter?: RateLimiter | undefined },
  actorContext: AuthorizedActionContext,
  actor: MailboxActingMember,
  connectionId: string,
  changes: UpdateMailboxConnectionBody,
): Promise<MailboxConnectionRecord> => {
  const limiter = deps.rateLimiter ?? createRateLimiter(deps.prisma)
  const connection = await updateMailboxConnection(deps.prisma, {
    ...changes,
    actor,
    connectionId,
    organizationId: actorContext.tenant.organizationId,
  }, {
    encryptionSecret: deps.encryptionKeyRing,
    checkProofRate: (bucket, rule, identity) => limiter.check(bucket, rule, identity),
  })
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
