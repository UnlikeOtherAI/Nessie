import { Prisma, type PrismaClient } from '@prisma/client'
import {
  fileSentCopy, ImapError, normalizeMessageId, readReturnedMail, withImap,
  type ImapSession, type MailboxEndpoints, type ReturnedMail,
} from '@nessie/agent-mail'
import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import type { MailBounce } from '@nessie/schemas'

import { ringMailDelivery } from './mail-delivery-alerts.js'
import { mailBouncesOf, nextMailboxFollowUp } from './mailbox-delivery.js'
import { mailboxDialOptions, mailboxEndpointsFor, type MailboxConnectionRow } from './mailbox-connection-endpoints.js'

/**
 * What is still owed to an email after its server took it: one copy in the
 * Sent folder, and a look for its return (docs/standards/connected-mailboxes/delivery.md).
 * One sign-in serves every email of a mailbox that is due.
 */

/** A mailbox that takes longer is let go before another worker may take its emails. */
const SESSION_MS = 2 * 60 * 1000
const LEASE_MS = 5 * 60 * 1000
/** A copy that could not be filed for this long is given up, and the sealed message erased. */
const COPY_KEPT_MS = 24 * 60 * 60 * 1000
const MAILBOXES_PER_SWEEP = 10
const EMAILS_PER_MAILBOX = 50
const MAX_BOUNCES = 100
const COPIES_IN_MEMORY = 2
/** One email to many dead addresses is one piece of news, not a hundred. */
const MAX_ALERTS = 5

const copyPurpose = (actionId: string): string => `mailbox.sent-copy.${actionId}`

export const sealSentCopy = (secret: EncryptionKeyRingInput, actionId: string, mime: string): string =>
  sealSecret(secret, mime, copyPurpose(actionId))

type FollowUpSession = Parameters<typeof fileSentCopy>[0] & Parameters<typeof readReturnedMail>[0]

export type MailboxFollowUpDeps = {
  encryptionSecret: EncryptionKeyRingInput
  now?: () => Date
  /** Whether the mailbox may still be read in the background; the arrival listener asks the same. */
  authorize?: (connection: MailboxConnectionRow) => Promise<boolean>
  /** Test seam only; production always dials through the shared address vetting. */
  openMailbox?: (endpoints: MailboxEndpoints, work: (session: FollowUpSession) => Promise<void>) => Promise<void>
}

/** Folders open read-only: looking for a return never marks anything as seen. */
const dialMailbox = (endpoints: MailboxEndpoints, work: (session: ImapSession) => Promise<void>): Promise<void> =>
  withImap(endpoints, {
    ...mailboxDialOptions(), externalReader: true, signal: AbortSignal.timeout(SESSION_MS),
  }, work)

/** What a follow-up needs of an email. Its sealed copy may be as large as the email, so it is read when it is filed. */
const FOLLOWED = {
  id: true, organizationId: true, ownerUserId: true, connectionId: true, clientRequestId: true, sourceRevision: true,
  messageId: true, sentAt: true, bouncedAt: true, followUpAt: true,
} as const satisfies Prisma.MailboxSendActionSelect

type FollowedEmail = Prisma.MailboxSendActionGetPayload<{ select: typeof FOLLOWED }>
type WatchedEmail = FollowedEmail & { sentAt: Date }

/** Take what is due. The date read is part of the condition, so one worker gets each email. */
const claimDue = async (
  prisma: PrismaClient, connectionId: string, now: Date, lease: Date,
): Promise<FollowedEmail[]> => {
  const due = await prisma.mailboxSendAction.findMany({
    where: { connectionId, followUpAt: { lte: now } }, orderBy: { followUpAt: 'asc' }, take: EMAILS_PER_MAILBOX,
    select: FOLLOWED,
  })
  const claimed: FollowedEmail[] = []
  for (const row of due) {
    const taken = await prisma.mailboxSendAction.updateMany({
      where: { id: row.id, followUpAt: row.followUpAt }, data: { followUpAt: lease, followedUpAt: now },
    })
    if (taken.count === 1) claimed.push(row)
  }
  return claimed
}

/** The mailbox this email left from, still in the hands it was sent by and not turned off by them. */
const stillWatched = (row: FollowedEmail, connection: MailboxConnectionRow): row is WatchedEmail =>
  row.sentAt !== null && connection.status !== 'disabled' && (connection.ownerUserId === null
    ? row.sourceRevision === null
    : connection.ownerUserId === row.ownerUserId && connection.ownershipRevision === row.sourceRevision)

const settle = async (
  prisma: PrismaClient, row: WatchedEmail, returned: readonly ReturnedMail[], next: Date | null, now: Date, lease: Date,
): Promise<boolean> => prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT id FROM mailbox_send_actions WHERE id = ${row.id}::uuid FOR UPDATE`
  const current = await tx.mailboxSendAction.findUniqueOrThrow({ where: { id: row.id }, select: { bounces: true } })
  const known = mailBouncesOf(current.bounces)
  const fresh: MailBounce[] = []
  for (const item of returned) {
    if (known.length + fresh.length >= MAX_BOUNCES) break
    if ([...known, ...fresh].some((bounce) => bounce.address === item.address)) continue
    fresh.push({ address: item.address, reason: item.reason, detail: item.detail,
      reportedAt: item.reportedAt.toISOString() })
  }
  if (fresh.length > 0) {
    await tx.mailboxSendAction.update({ where: { id: row.id }, select: { id: true }, data: {
      bounces: [...known, ...fresh] as Prisma.InputJsonValue, bouncedAt: row.bouncedAt ?? now,
    } })
    await ringMailDelivery(tx, row, fresh.slice(0, Math.max(0, MAX_ALERTS - known.length))
      .map((bounce) => ({ outcome: 'bounced', recipient: bounce.address, reason: bounce.reason })),
    { source: 'mailbox', attemptAt: row.sentAt })
  }
  // New mail may have brought the next look forward meanwhile; that one stands.
  await tx.mailboxSendAction.updateMany({ where: { id: row.id, followUpAt: lease }, data: { followUpAt: next } })
  return fresh.length > 0
})

let copiesInMemory = 0
const waitingCopies: (() => void)[] = []

/** A copy may be as large as an email with all its files, so only a few are opened at a time. */
const withCopyInMemory = async <T>(work: () => Promise<T>): Promise<T> => {
  if (copiesInMemory >= COPIES_IN_MEMORY) await new Promise<void>((resolve) => { waitingCopies.push(resolve) })
  else copiesInMemory += 1
  try {
    return await work()
  } finally {
    // Its place goes straight to the next in line, so nobody arriving now can take it as well.
    const next = waitingCopies.shift()
    if (next) next()
    else copiesInMemory -= 1
  }
}

const fileCopy = (
  prisma: PrismaClient, session: FollowUpSession, row: WatchedEmail, connection: MailboxConnectionRow,
  deps: MailboxFollowUpDeps,
): Promise<void> => withCopyInMemory(async () => {
  const { sentCopyCiphertext } = await prisma.mailboxSendAction.findUniqueOrThrow({
    where: { id: row.id }, select: { sentCopyCiphertext: true },
  })
  if (!sentCopyCiphertext) return
  await fileSentCopy(session, {
    imapHost: connection.imapHost, smtpHost: connection.smtpHost, messageId: row.messageId, sentAt: row.sentAt,
    mime: openSecret(deps.encryptionSecret, sentCopyCiphertext, copyPurpose(row.id)),
  })
  await prisma.mailboxSendAction.update({
    where: { id: row.id }, data: { sentCopyCiphertext: null }, select: { id: true },
  })
})

const fileOwedCopies = async (
  prisma: PrismaClient, session: FollowUpSession, watched: readonly WatchedEmail[], connection: MailboxConnectionRow,
  deps: MailboxFollowUpDeps,
): Promise<void> => {
  const owed = new Set((await prisma.mailboxSendAction.findMany({
    where: { id: { in: watched.map(({ id }) => id) }, sentCopyCiphertext: { not: null } }, select: { id: true },
  })).map(({ id }) => id))
  for (const row of watched.filter(({ id }) => owed.has(id))) {
    try {
      await fileCopy(prisma, session, row, connection, deps)
    } catch (error) {
      // The next look tries again. Nothing about the mailbox or the email is logged.
      console.error('[mailbox-send-follow-up] a Sent copy could not be filed')
      // A server that says no may still take the next one; a lost connection takes none.
      if (!(error instanceof ImapError)) return
    }
  }
}

const followUpMailbox = async (
  prisma: PrismaClient, connectionId: string, deps: MailboxFollowUpDeps,
): Promise<string[]> => {
  const now = deps.now?.() ?? new Date()
  const lease = new Date(now.getTime() + LEASE_MS)
  const rows = await claimDue(prisma, connectionId, now, lease)
  const connection = await prisma.mailboxConnection.findUnique({ where: { id: connectionId } })
  if (!connection || rows.length === 0) return []
  const watched = rows.filter((row) => stillWatched(row, connection))
  const ended = rows.filter((row) => !stillWatched(row, connection))
  if (ended.length > 0) {
    await prisma.mailboxSendAction.updateMany({ where: { id: { in: ended.map(({ id }) => id) } },
      data: { followUpAt: null, sentCopyCiphertext: null } })
  }
  let returned: ReturnedMail[] = []
  let looked = false
  try {
    if (watched.length > 0 && connection.status === 'active' && (await deps.authorize?.(connection) ?? true)) {
      const endpoints = await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret)
      await (deps.openMailbox ?? dialMailbox)(endpoints, async (session) => {
        // First what came back: a large copy may use up the session, and only it can wait.
        try {
          returned = await readReturnedMail(session, {
            messageIds: new Set(watched.flatMap((row) => normalizeMessageId(row.messageId) ?? [])),
            since: new Date(Math.min(...watched.map((row) => row.sentAt.getTime()))),
          })
          looked = true
        } catch {
          console.error('[mailbox-send-follow-up] a mailbox could not be searched for returned mail')
        }
        await fileOwedCopies(prisma, session, watched, connection, deps)
      })
    }
  } catch {
    console.error('[mailbox-send-follow-up] a mailbox could not be read')
  }
  const bounced: string[] = []
  for (const row of watched) {
    const own = returned.filter((item) => item.messageId === normalizeMessageId(row.messageId))
    const next = nextMailboxFollowUp(row.sentAt, now, { looked })
    if (await settle(prisma, row, own, next, now, lease)) bounced.push(row.id)
  }
  const copiesGivenUp = watched.filter((row) => now.getTime() - row.sentAt.getTime() >= COPY_KEPT_MS)
  if (copiesGivenUp.length > 0) {
    await prisma.mailboxSendAction.updateMany({
      where: { id: { in: copiesGivenUp.map(({ id }) => id) }, sentCopyCiphertext: { not: null } },
      data: { sentCopyCiphertext: null },
    })
  }
  return bounced
}

/** Follow up every mailbox with an email due, and answer which emails came back. */
export const sweepMailboxFollowUps = async (
  prisma: PrismaClient, deps: MailboxFollowUpDeps,
): Promise<{ bounced: string[] }> => {
  const now = deps.now?.() ?? new Date()
  const due = await prisma.mailboxSendAction.findMany({
    where: { followUpAt: { lte: now } }, distinct: ['connectionId'], orderBy: { followUpAt: 'asc' },
    select: { connectionId: true }, take: MAILBOXES_PER_SWEEP,
  })
  const bounced = await Promise.all(due.map(({ connectionId }) =>
    followUpMailbox(prisma, connectionId, deps).catch(() => {
      // One mailbox's trouble never holds another's: its lease runs out and it is read again.
      console.error('[mailbox-send-follow-up] a mailbox could not be followed up')
      return []
    })))
  return { bounced: bounced.flat() }
}

/**
 * New mail may be a return, so the emails still watched for are looked at now
 * rather than at their next date: at most once a minute in the first hour, then
 * once an hour. An email whose copy is still owed keeps its own date, because
 * two workers filing it at once would leave two.
 */
export const expectReturnedMail = async (
  tx: Prisma.TransactionClient, connectionId: string, now: Date,
): Promise<void> => {
  const at = Prisma.sql`${now.toISOString()}::timestamp(3)`
  await tx.$executeRaw`
    WITH sooner AS (
      SELECT id, GREATEST(${at}, followed_up_at + CASE WHEN sent_at > ${at} - interval '1 hour'
        THEN interval '1 minute' ELSE interval '1 hour' END) AS at
      FROM mailbox_send_actions
      WHERE connection_id = ${connectionId}::uuid AND follow_up_at IS NOT NULL
        AND followed_up_at IS NOT NULL AND sent_copy_ciphertext IS NULL
    )
    UPDATE mailbox_send_actions AS action SET follow_up_at = sooner.at
    FROM sooner WHERE action.id = sooner.id AND action.follow_up_at > sooner.at`
}
