import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import type {
  ConnectedMailAccountRecord,
  ConnectedMailSource,
  ConnectedMailThreadSummary,
  ConnectedMailUnifiedThreadsQuery,
} from '@nessie/schemas'

import { listConnectedMailAccounts } from './connected-mail-accounts.js'
import { ConnectedMailError, externalReadFor, type Actor, type ConnectedMailDeps } from './connected-mail-core.js'
import { listConnectedMailThreads } from './connected-mail.js'

/**
 * All Inboxes: every readable account's inbox merged newest first. One account
 * that is slow, broken or signed out is reported beside the others, never
 * instead of them.
 */

const ACCOUNT_CONCURRENCY = 3
const ACCOUNT_TIMEOUT_MS = 6_000

export type ConnectedMailDegradedAccount = {
  accountId: string
  source: ConnectedMailSource
  label: string
  reason: 'timeout' | 'needs_reauthorization' | 'unavailable' | 'stale_cursor' | 'unsupported_filter'
}

export type ConnectedMailUnifiedPage = {
  items: ConnectedMailThreadSummary[]
  nextCursor?: string
  degraded: ConnectedMailDegradedAccount[]
}

/**
 * Where one account's feed stands: the provider page being consumed, and the
 * last thread of it already shown. `null` means the account is exhausted.
 */
type Position = { c?: string; t?: number; h?: string }
type Cursors = Record<string, string | null>

const decodeCursor = (cursor: string | undefined): Cursors => {
  if (!cursor) return {}
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { cursors?: unknown }
    const cursors = parsed.cursors
    if (cursors && typeof cursors === 'object' && !Array.isArray(cursors)
      && Object.values(cursors).every((value) => value === null || typeof value === 'string')) {
      return cursors as Cursors
    }
  } catch {
    // Falls through to the one cursor refusal.
  }
  throw new ConnectedMailError('STALE_CURSOR')
}

const positionOf = (value: string | undefined): Position => {
  if (!value) return {}
  try {
    return JSON.parse(value) as Position
  } catch {
    throw new ConnectedMailError('STALE_CURSOR')
  }
}

const keyOf = (item: ConnectedMailThreadSummary) => ({
  time: item.receivedAt ? Date.parse(item.receivedAt) : 0,
  hash: createHash('sha256').update(item.id).digest('base64url').slice(0, 12),
})

type Key = ReturnType<typeof keyOf>

/** Newest first; equal instants order by a stable digest of the thread id. */
const compareKeys = (left: Key, right: Key): number =>
  right.time - left.time || (left.hash < right.hash ? -1 : left.hash > right.hash ? 1 : 0)

const degradedReason = (error: unknown): ConnectedMailDegradedAccount['reason'] => {
  if (!(error instanceof ConnectedMailError)) return 'unavailable'
  if (error.code === 'NEEDS_REAUTHORIZATION') return 'needs_reauthorization'
  if (error.code === 'STALE_CURSOR') return 'stale_cursor'
  if (error.code === 'UNSUPPORTED_FILTER') return 'unsupported_filter'
  return 'unavailable'
}

class AccountTimeout extends Error {}

const withTimeout = async <T>(work: Promise<T>, milliseconds: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([work, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new AccountTimeout()), milliseconds)
    })])
  } finally {
    clearTimeout(timer)
  }
}

type Feed = {
  key: string
  account: ConnectedMailAccountRecord
  position: Position
  entries: Array<{ key: Key; item: ConnectedMailThreadSummary }>
  providerCursor?: string
}

export const listUnifiedConnectedMailThreads = async (
  prisma: PrismaClient,
  actor: Actor,
  query: ConnectedMailUnifiedThreadsQuery,
  deps: ConnectedMailDeps,
): Promise<ConnectedMailUnifiedPage> => {
  const external = externalReadFor(deps)
  const cursors = decodeCursor(query.cursor)
  const filters = { ...query, cursor: undefined }
  const accounts = await listConnectedMailAccounts(prisma, actor)
  const degraded: ConnectedMailDegradedAccount[] = []
  const report = (account: ConnectedMailAccountRecord, reason: ConnectedMailDegradedAccount['reason']) =>
    degraded.push({ accountId: account.id, source: account.source, label: account.label, reason })
  const next: Cursors = { ...cursors }

  for (const account of accounts) {
    if (account.status === 'needs_reauthorization') report(account, 'needs_reauthorization')
  }
  const queue = accounts.filter((account) => account.canRead && cursors[`${account.source}:${account.id}`] !== null)
  const feeds: Feed[] = []
  let index = 0
  await Promise.all(Array.from({ length: Math.min(ACCOUNT_CONCURRENCY, queue.length) }, async () => {
    while (index < queue.length) {
      const account = queue[index++]!
      const key = `${account.source}:${account.id}`
      const position = positionOf(cursors[key] ?? undefined)
      try {
        const page = await withTimeout(listConnectedMailThreads(prisma, actor, {
          ...filters,
          source: account.source,
          accountId: account.id,
          // IMAP already defaults to INBOX; the label providers default to all mail.
          ...(account.source === 'mailbox' || (external && !external.allowFolders) ? {} : { folder: 'inbox' }),
          ...(position.c ? { cursor: position.c } : {}),
        }, deps), deps.unifiedAccountTimeoutMs ?? ACCOUNT_TIMEOUT_MS)
        const accountRef = { accountId: account.id, source: account.source, label: account.label,
          address: account.address, scope: account.scope }
        const shown = position.t === undefined ? null : { time: position.t, hash: position.h ?? '' }
        feeds.push({
          key,
          account,
          position,
          providerCursor: page.nextCursor,
          entries: page.items
            .map((item) => ({ key: keyOf(item), item: { folder: 'INBOX', ...item, accountRef } }))
            .filter((entry) => !shown || compareKeys(entry.key, shown) > 0)
            .sort((left, right) => compareKeys(left.key, right.key)),
        })
      } catch (error) {
        // The account keeps its place and is tried again on the next page.
        report(account, error instanceof AccountTimeout ? 'timeout' : degradedReason(error))
      }
    }
  }))

  const merged = feeds
    .flatMap((feed) => feed.entries.map((entry) => ({ feed, entry })))
    .sort((left, right) => compareKeys(left.entry.key, right.entry.key) || left.feed.key.localeCompare(right.feed.key))
  const taken = new Map<Feed, number>()
  const items: ConnectedMailThreadSummary[] = []
  for (const { feed, entry } of merged) {
    if (items.length >= query.pageSize) break
    items.push(entry.item)
    const count = (taken.get(feed) ?? 0) + 1
    taken.set(feed, count)
    // Anything older than this account's page end may be preceded by its next page.
    if (count === feed.entries.length && feed.providerCursor) break
  }
  for (const feed of feeds) {
    const count = taken.get(feed) ?? 0
    if (count === feed.entries.length) {
      next[feed.key] = feed.providerCursor ? JSON.stringify({ c: feed.providerCursor }) : null
      continue
    }
    const last = count > 0 ? feed.entries[count - 1]!.key : null
    next[feed.key] = JSON.stringify(last ? { c: feed.position.c, t: last.time, h: last.hash } : feed.position)
  }

  const more = feeds.some((feed) => next[feed.key] !== null)
  return {
    items,
    degraded,
    ...(more ? { nextCursor: Buffer.from(JSON.stringify({ cursors: next })).toString('base64url') } : {}),
  }
}
