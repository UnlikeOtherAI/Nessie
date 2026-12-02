import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, MailboxConnectionRecord, UpdateMailboxConnectionBody } from '@nessie/schemas'
import { MailboxConnectionError, updateMailboxConnection, type MailboxActingMember } from '@nessie/team-admin'

import { emitAuditEvent } from './audit.js'
import { createRateLimiter, type RateLimiter } from './rate-limit.js'

/**
 * How often one person may have Nessie sign in to a mail server through Edit.
 * A proof is a real login at the provider, and one that fails never saves, so
 * without a budget an editor could repeat it until the provider locks the
 * account out. Counted per person, and per person and mailbox, in the shared
 * store, so every replica counts together. A rename dials nothing and is free.
 */
const PROOFS_PER_MAILBOX = { max: 10, windowMs: 10 * 60_000 }
const PROOFS_PER_PERSON = { max: 30, windowMs: 10 * 60_000 }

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
  if (Object.keys(changes).some((field) => field !== 'label')) {
    const limiter = deps.rateLimiter ?? createRateLimiter(deps.prisma)
    const person = actorContext.actor.actorId
    const hits = [
      await limiter.check('mailbox.edit.proof.person', PROOFS_PER_PERSON, person),
      await limiter.check('mailbox.edit.proof.mailbox', PROOFS_PER_MAILBOX, `${person}:${connectionId}`),
    ]
    if (hits.some((hit) => hit.limited)) {
      throw new MailboxConnectionError('rate_limited',
        'Too many sign-in checks for this mailbox. Try again in a few minutes.')
    }
  }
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
