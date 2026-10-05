import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AT_REST_SECRET_PURPOSE,
  openSecret,
  sealSecret,
  toEncryptionKeyRing,
  type EncryptionKeyRingInput,
} from '@nessie/runtime'

import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from './errors.js'
import { LIVE_SESSION_STATUSES } from './session-foundation.js'

/**
 * Secure entry: a password a person typed on a card, entered into one page by
 * the worker and never by a model
 * (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md →
 * "Secure entry into a page").
 *
 * The card press seals the value into `browser_secret_fills`. This module is
 * the only place it is opened again, and it opens it for exactly two callers:
 * the fill (`takeSecureEntryForFill`), which hands it to the worker for one
 * `Input.insertText` into a password field, and the scrub
 * (`loadSecureEntryScrub`), which replaces it in everything a browser verb of
 * that session hands a model. Nothing else can read it back.
 */

/** What a filled value reads as wherever a model would otherwise see it. */
export const SECURE_ENTRY_MASK = '[secure entry]'

/**
 * The scrub replaces every exact occurrence, so a short value would deface
 * unrelated page text — every "a" or "12" on the page — without protecting
 * anything a guess could not reach. Values shorter than this are entered but
 * not scrubbed; a password field's own value is withheld whatever its length.
 */
export const SECURE_ENTRY_MIN_SCRUB_LENGTH = 4

/** A secure entry lives as long as the card that asked for it. */
export const SECURE_ENTRY_TTL_MS = 15 * 60 * 1000

/** Failed checks before entry; the third burns the row and the agent asks again. */
export const SECURE_ENTRY_MAX_ATTEMPTS = 3

/** Text in, the same text with every filled value of the session masked. */
export type SecureEntryScrub = (text: string) => string

type FillDatabase = Pick<PrismaClient, 'browserSecretFill'> | Prisma.TransactionClient

const PURPOSE = AT_REST_SECRET_PURPOSE.browserSecretFill

/** Seal a typed value for its row; the press is the only writer. */
export const sealSecureEntry = (
  encryption: EncryptionKeyRingInput,
  value: string,
): { keyVersion: string; sealedValue: Uint8Array<ArrayBuffer> } => ({
  keyVersion: toEncryptionKeyRing(encryption).activeVersion,
  sealedValue: Uint8Array.from(Buffer.from(sealSecret(encryption, value, PURPOSE), 'utf8')),
})

const openSecureEntry = (encryption: EncryptionKeyRingInput, sealed: Uint8Array): string =>
  openSecret(encryption, Buffer.from(sealed).toString('utf8'), PURPOSE)

const unreadable = (): CloudBrowserError => new CloudBrowserError(
  CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
  'A password entered into this browser cannot be checked against what the page shows, so nothing it '
    + 'shows is returned. Close the browser with browser_close and open it again.',
)

const escapeForPattern = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/**
 * One pass over the text: the longest value first, and the mask itself matched
 * and kept, so scrubbing text that was already scrubbed changes nothing — a
 * value that happens to be part of "[secure entry]" cannot eat into a mask.
 */
const scrubberFor = (values: readonly string[]): SecureEntryScrub => {
  const scrubbable = [...new Set(values)]
    .filter((value) => value.length >= SECURE_ENTRY_MIN_SCRUB_LENGTH)
    .sort((a, b) => b.length - a.length)
  if (scrubbable.length === 0) return (text) => text
  const pattern = new RegExp(
    `(${escapeForPattern(SECURE_ENTRY_MASK)})|${scrubbable.map(escapeForPattern).join('|')}`,
    'gu',
  )
  return (text) => text.replace(pattern, (_match, mask: string | undefined) => mask ?? SECURE_ENTRY_MASK)
}

/**
 * The scrub for these sessions: every value entered into one of them, opened
 * once per call so a verb scrubs all of its output with one read. Fails closed
 * — a value this deployment cannot open is a value it cannot mask, so the
 * caller returns nothing rather than text that may carry it.
 */
export const loadSecureEntryScrub = async (
  prisma: FillDatabase,
  input: { encryptionSecret: EncryptionKeyRingInput | undefined; sessionIds: readonly string[] },
): Promise<SecureEntryScrub> => {
  if (input.sessionIds.length === 0) return scrubberFor([])
  const rows = await prisma.browserSecretFill.findMany({
    where: { consumedSessionId: { in: [...input.sessionIds] } },
    select: { sealedValue: true },
  })
  if (rows.length === 0) return scrubberFor([])
  const encryption = input.encryptionSecret
  if (!encryption) throw unreadable()
  try {
    return scrubberFor(rows.map((row) => openSecureEntry(encryption, row.sealedValue)))
  } catch {
    throw unreadable()
  }
}

export type SecureEntryRecord = {
  id: string
  agentId: string
  agentBrowserId: string
  origin: string
  attempts: number
  consumedAt: Date | null
  consumedSessionId: string | null
  expiresAt: Date
}

/** The row a fill checks before anything is opened: never the value. */
export const findSecureEntry = (
  prisma: FillDatabase,
  input: { fillId: string; organizationId: string },
): Promise<SecureEntryRecord | null> =>
  prisma.browserSecretFill.findFirst({
    where: { id: input.fillId, organizationId: input.organizationId },
    select: {
      agentBrowserId: true,
      agentId: true,
      attempts: true,
      consumedAt: true,
      consumedSessionId: true,
      expiresAt: true,
      id: true,
      origin: true,
    },
  })

/**
 * A check failed before anything was entered: count it, and burn the row on
 * the third. True when this failure burned it.
 */
export const recordSecureEntryFailure = async (prisma: FillDatabase, fillId: string): Promise<boolean> => {
  await prisma.browserSecretFill.updateMany({
    where: { id: fillId, consumedAt: null },
    data: { attempts: { increment: 1 } },
  })
  const burned = await prisma.browserSecretFill.deleteMany({
    where: { id: fillId, consumedAt: null, attempts: { gte: SECURE_ENTRY_MAX_ATTEMPTS } },
  })
  return burned.count === 1
}

/** A row nobody can use any more — expired, or entered into a session that has ended. */
export const deleteSecureEntry = async (prisma: FillDatabase, fillId: string): Promise<void> => {
  await prisma.browserSecretFill.deleteMany({ where: { id: fillId } })
}

/**
 * Claim the entry for this session and open its value: one conditional UPDATE,
 * so two fills racing for one row have one winner. It commits before the
 * worker types, so the scrub covers the session from the moment the value can
 * exist in it — a worker that dies mid-entry leaves the session scrubbed, not a
 * value nobody masks. Null when the row is gone, used, expired or burned.
 */
export const takeSecureEntryForFill = async (
  prisma: Pick<PrismaClient, 'browserSecretFill'>,
  input: {
    encryptionSecret: EncryptionKeyRingInput
    fillId: string
    loaderId: string
    now?: Date
    sessionId: string
  },
): Promise<string | null> => {
  const now = input.now ?? new Date()
  const claimed = await prisma.browserSecretFill.updateMany({
    where: {
      id: input.fillId,
      consumedAt: null,
      expiresAt: { gt: now },
      attempts: { lt: SECURE_ENTRY_MAX_ATTEMPTS },
    },
    data: { consumedAt: now, consumedLoaderId: input.loaderId, consumedSessionId: input.sessionId },
  })
  if (claimed.count !== 1) return null
  const row = await prisma.browserSecretFill.findUniqueOrThrow({
    where: { id: input.fillId },
    select: { sealedValue: true },
  })
  try {
    return openSecureEntry(input.encryptionSecret, row.sealedValue)
  } catch {
    throw new CloudBrowserError(
      CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
      'This secure entry cannot be read on this deployment, so nothing was entered. Ask for it again.',
    )
  }
}

/** Whether a value was entered into this document of the session (`browser_download`'s refusal). */
export const documentHoldsSecureEntry = async (
  prisma: FillDatabase,
  input: { loaderId: string; sessionId: string },
): Promise<boolean> =>
  (await prisma.browserSecretFill.count({
    where: { consumedLoaderId: input.loaderId, consumedSessionId: input.sessionId },
  })) > 0

/** The sessions are being released: what was entered into them goes with them. */
export const forgetSecureEntries = async (
  prisma: FillDatabase,
  sessionIds: readonly string[],
): Promise<void> => {
  if (sessionIds.length === 0) return
  await prisma.browserSecretFill.deleteMany({ where: { consumedSessionId: { in: [...sessionIds] } } })
}

/**
 * The card sweep's share: an entry nobody used is gone at its deadline, and one
 * whose session has ended goes too — the release deletes it, and this catches a
 * session that ended some other way.
 */
export const deleteSpentSecureEntries = async (
  prisma: Pick<PrismaClient, 'browserSecretFill' | '$executeRaw'>,
  now: Date = new Date(),
): Promise<number> => {
  const expired = await prisma.browserSecretFill.deleteMany({
    where: { consumedAt: null, expiresAt: { lte: now } },
  })
  const orphaned = await prisma.$executeRaw(Prisma.sql`
    DELETE FROM browser_secret_fills f
    WHERE f.consumed_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM cloud_browser_sessions s
        WHERE s.id = f.consumed_session_id
          AND s.status::text IN (${Prisma.join([...LIVE_SESSION_STATUSES])})
      )
  `)
  return expired.count + orphaned
}

export const __testing = { scrubberFor }
