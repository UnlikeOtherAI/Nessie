import { Prisma, type PrismaClient } from '@prisma/client'
import { needsReauthorization } from '@nessie/comms-connect'
import { GmailApiError } from '@nessie/comms-google'
import { MicrosoftApiError } from '@nessie/comms-microsoft'
import {
  connectionHealthAlertKey,
  type ConnectionHealthAlertMetadata,
  type ConnectionHealthReason,
} from '@nessie/schemas'

/**
 * A person's own mail or calendar connection owns the way they find out it
 * stopped working (docs/standards/capability-health-alerts.md → "A person's
 * mail and calendar"). The failure is classified into a state that names its
 * remedy (`ConnectionHealthReason`), kept on the connection, and each change
 * bumps `health_revision` in one conditional UPDATE, which is the claim: the
 * owner, and nobody else, gets at most one `connection_health` bell row per
 * revision, through the `user_alerts (user_id, event_key)` uniqueness. A
 * change back to working rings nothing; it happens only when the person
 * connects again or allows the calendar, never by itself.
 */

type Db = PrismaClient | Prisma.TransactionClient

type Claimed = { healthRevision: number; organizationId: string; ownerUserId: string | null; account: string }

const ringOwner = async (
  db: Db,
  input: { claimed: Claimed; link: { commsConnectionId: string } | { mailboxConnectionId: string };
    metadata: ConnectionHealthAlertMetadata; connectionId: string },
): Promise<void> => {
  if (!input.claimed.ownerUserId) return
  await db.userAlert.createMany({
    data: [{
      organizationId: input.claimed.organizationId,
      userId: input.claimed.ownerUserId,
      kind: 'connection_health',
      ...input.link,
      eventKey: connectionHealthAlertKey(input.metadata.source, input.connectionId, input.claimed.healthRevision),
      metadata: input.metadata as Prisma.InputJsonValue,
    }],
    skipDuplicates: true,
  })
}

/**
 * Record a Google or Microsoft account's health: `reason` when it stopped
 * working, null when the person has just connected it again. Answers the new
 * revision, or null when nothing changed (the same reason already stood, or
 * the account was disconnected).
 */
export const recordCommsConnectionHealth = async (
  db: Db,
  input: { connectionId: string; reason: ConnectionHealthReason | null },
): Promise<number | null> => {
  const rows = await db.$queryRaw<Array<Claimed & { provider: string }>>(Prisma.sql`
    UPDATE comms_connections
    SET health_reason = ${input.reason}::text,
        health_revision = health_revision + 1,
        updated_at = now()
    WHERE id = ${input.connectionId}::uuid
      AND status <> 'disconnected'
      AND health_reason IS DISTINCT FROM ${input.reason}::text
    RETURNING health_revision AS "healthRevision", organization_id::text AS "organizationId",
      owner_user_id::text AS "ownerUserId", provider::text AS provider, external_user_id AS account`)
  const claimed = rows[0]
  if (!claimed) return null
  if (input.reason !== null && (claimed.provider === 'google' || claimed.provider === 'microsoft')) {
    await ringOwner(db, {
      claimed,
      connectionId: input.connectionId,
      link: { commsConnectionId: input.connectionId },
      metadata: { source: 'comms', reason: input.reason, provider: claimed.provider, account: claimed.account.slice(0, 320) },
    })
  }
  return claimed.healthRevision
}

/**
 * A mailbox connected by address and password stopped signing in. Its own
 * status (`needs_reauthorization`, with its reason in words) is the state; this
 * moves it there from `active` and rings its owner once. A shared team mailbox
 * has no owner, and its people are not told here (Admin › Overview counts it).
 */
export const markMailboxNeedsReauthorizationWithHealth = async (
  db: Db,
  input: {
    connectionId: string
    statusReason: string
    capturedOwner?: { ownerUserId: string | null; ownershipRevision: number }
  },
): Promise<boolean> => {
  const owner = input.capturedOwner
  const rows = await db.$queryRaw<Claimed[]>(Prisma.sql`
    UPDATE mailbox_connections
    SET status = 'needs_reauthorization',
        status_reason = ${input.statusReason}::text,
        health_revision = health_revision + 1,
        updated_at = now()
    WHERE id = ${input.connectionId}::uuid
      AND status = 'active'
      ${owner ? Prisma.sql`AND owner_user_id IS NOT DISTINCT FROM ${owner.ownerUserId}::uuid
        AND ownership_revision = ${owner.ownershipRevision}` : Prisma.empty}
    RETURNING health_revision AS "healthRevision", organization_id::text AS "organizationId",
      owner_user_id::text AS "ownerUserId", address AS account`)
  const claimed = rows[0]
  if (!claimed) return false
  await ringOwner(db, {
    claimed,
    connectionId: input.connectionId,
    link: { mailboxConnectionId: input.connectionId },
    metadata: { source: 'mailbox', reason: 'sign_in_again', provider: 'mailbox', account: claimed.account.slice(0, 320) },
  })
  return true
}

/**
 * What a failed calendar call says about the account, read from the
 * provider's typed error and never from its words: a refused sign-in is
 * `sign_in_again`; a refused scope or consent is `calendar_not_allowed`;
 * anything else (a timeout, a rate limit, an outage) is no change of state.
 */
export const classifyCalendarFailure = (error: unknown): ConnectionHealthReason | null => {
  if (needsReauthorization(error)) return 'sign_in_again'
  if (error instanceof GmailApiError && error.scopeMissing) return 'calendar_not_allowed'
  if (error instanceof MicrosoftApiError && error.authorizationBlocked) return 'calendar_not_allowed'
  return null
}
