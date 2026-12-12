import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import {
  parseExactReferences,
  REMOTE_SEARCH_DEADLINE_MS,
  searchTerms,
  type EntitySearchGenerator,
  type GeneratorOutcome,
  type GeneratorRequest,
  type SearchHit,
} from '@nessie/retrieval'
import {
  buildEntityPath,
  decodeCompositeEntityId,
  encodeCompositeEntityId,
  type ConnectedMailAccountRecord,
  type ConnectedMailSource,
  type ConnectedMailThreadSummary,
  type ConnectedMailUnifiedThreadsQuery,
  type SearchSourceCoverage,
} from '@nessie/schemas'

import { listConnectedMailAccounts } from './connected-mail-accounts.js'
import { ConnectedMailError, externalReadFor, type Actor, type ConnectedMailDeps } from './connected-mail-core.js'
import { listConnectedMailThreads, readConnectedMailConversation } from './connected-mail.js'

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

/**
 * Connected mail in the shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * Admission is the account list: the viewer's own accounts and the team's
 * shared mailboxes they may read now (`listConnectedMailAccounts`), and each
 * provider searches only its own account, so a mailbox the viewer cannot read
 * is never asked and never named. Every account is one source with its own
 * share of the remote deadline, read as a bounded, cancellable read that
 * leaves drafts, spam and deleted mail out before any snippet is formed. A
 * slow or failing account is named in coverage and never delays the others
 * past its share; providers answer newest first with no score, so the rank is
 * each account's own order, interleaved.
 */

/**
 * Each account's share of the shared search's remote deadline, so the kind
 * reports per account instead of being cut off whole.
 */
export const CONNECTED_MAIL_SEARCH_ACCOUNT_MS = REMOTE_SEARCH_DEADLINE_MS - 500
const SEARCH_PAGE_MAX = 50
const CARD_TEXT_MAX = 300
const PASSAGE_MAX = 400

export type ConnectedMailSearchOptions = {
  accountDeadlineMs?: number
  /** The provider boundary; tests replace it. */
  provider?: { list?: typeof listConnectedMailThreads; read?: typeof readConnectedMailConversation }
}

type SearchedAccount = {
  account: ConnectedMailAccountRecord
  state: SearchSourceCoverage['state']
  found: ConnectedMailThreadSummary[]
  exact: ConnectedMailThreadSummary[]
}

const threadHit = (
  account: ConnectedMailAccountRecord,
  thread: Pick<ConnectedMailThreadSummary, 'id' | 'from' | 'subject' | 'snippet' | 'receivedAt' | 'unread'>,
  exact: boolean,
): SearchHit<'mail_thread'> => {
  const snippet = thread.snippet.replace(/\s+/g, ' ').trim()
  return {
    card: {
      ref: { kind: 'mail_thread', id: encodeCompositeEntityId('mail_thread', [account.source, account.id, thread.id]) },
      title: thread.subject.slice(0, CARD_TEXT_MAX),
      // The mailbox is named on every card, as the viewer knows it.
      context: [thread.from?.trim(), account.label].filter(Boolean).join(' · ').slice(0, CARD_TEXT_MAX),
      state: thread.unread ? 'unread' : null,
      updatedAt: thread.receivedAt,
      destination: buildEntityPath('mail_thread', { source: account.source, accountId: account.id, threadId: thread.id }),
      visual: null,
    },
    passage: !exact && snippet ? { text: snippet.slice(0, PASSAGE_MAX), field: 'body', label: null } : null,
    exact,
    basis: { source: account.source, accountId: account.id },
  }
}

/** Exact thread references naming this readable account; a reference to any other account answers as missing. */
const exactThreadsFor = (exactIds: readonly string[], account: ConnectedMailAccountRecord): string[] =>
  exactIds.flatMap((id) => {
    const parts = decodeCompositeEntityId('mail_thread', id)
    return parts && parts[0] === account.source && parts[1] === account.id ? [parts[2]] : []
  })

const searchConnectedMail = async (
  prisma: PrismaClient,
  actor: Actor,
  deps: ConnectedMailDeps,
  options: ConnectedMailSearchOptions,
  request: GeneratorRequest,
): Promise<GeneratorOutcome<'mail_thread'>> => {
  const deadlineAt = Date.now() + (options.accountDeadlineMs ?? CONNECTED_MAIL_SEARCH_ACCOUNT_MS)
  const accounts = await listConnectedMailAccounts(prisma, actor)
  if (accounts.length === 0) return { state: 'not_connected' }
  const list = options.provider?.list ?? listConnectedMailThreads
  const read = options.provider?.read ?? readConnectedMailConversation
  // Providers receive words only: no operator, address syntax or exact reference reaches a provider query.
  const words = searchTerms(parseExactReferences(request.query.text).remainder).join(' ')
  const pageSize = Math.min(Math.max(request.take, 1), SEARCH_PAGE_MAX)

  const exactThreads = (account: ConnectedMailAccountRecord, reads: ConnectedMailDeps) =>
    Promise.all(exactThreadsFor(request.query.exactIds, account).map(async (threadId) => {
      try {
        const { messages } = await read(prisma, actor, { source: account.source, accountId: account.id, threadId },
          reads)
        const first = messages[0]
        const last = messages.at(-1)
        return first && last ? [{ id: threadId, from: last.from, subject: first.subject, snippet: '',
          receivedAt: last.receivedAt, unread: false, hasAttachments: false, messageCount: messages.length }] : []
      } catch (error) {
        // A thread that is not there answers as missing; any other failure is the account's.
        if (error instanceof ConnectedMailError && error.code === 'NOT_FOUND') return []
        throw error
      }
    })).then((threads) => threads.flat())
  const searchAccount = async (account: ConnectedMailAccountRecord, signal: AbortSignal) => {
    const reads = { ...deps, externalMailRead: { signal } }
    const [found, exact] = await Promise.all([
      words
        ? list(prisma, actor, { source: account.source, accountId: account.id, query: words, pageSize }, reads)
          .then((page) => page.items)
        : [],
      exactThreads(account, reads),
    ])
    return { found, exact }
  }

  const searched = new Map<string, SearchedAccount>()
  const queue = accounts.filter((account) => account.canRead)
  for (const account of accounts) {
    if (!account.canRead) searched.set(account.id, { account, state: 'unavailable', found: [], exact: [] })
  }
  let index = 0
  await Promise.all(Array.from({ length: Math.min(ACCOUNT_CONCURRENCY, queue.length) }, async () => {
    while (index < queue.length) {
      const account = queue[index++]!
      const remaining = deadlineAt - Date.now()
      if (remaining <= 0 || request.signal.aborted) {
        searched.set(account.id, { account, state: 'timed_out', found: [], exact: [] })
        continue
      }
      const stop = new AbortController()
      try {
        const result = await withTimeout(searchAccount(account, AbortSignal.any([request.signal, stop.signal])),
          remaining)
        searched.set(account.id, { account, state: 'searched', ...result })
      } catch (error) {
        const late = error instanceof AccountTimeout
          || (error instanceof ConnectedMailError && error.code === 'ABORTED')
        searched.set(account.id, { account, state: late ? 'timed_out' : 'unavailable', found: [], exact: [] })
      } finally {
        // Whatever the account answered, nothing more is asked of its provider.
        stop.abort()
      }
    }
  }))

  const ordered = accounts.map((account) => searched.get(account.id)!)
  const exactHits = ordered.flatMap((entry) => entry.exact.map((thread) => threadHit(entry.account, thread, true)))
  const exactIds = new Set(exactHits.map((hit) => hit.card.ref.id))
  const ranked: SearchHit<'mail_thread'>[] = []
  for (let rank = 0; ranked.length < request.take; rank += 1) {
    const atRank = ordered.flatMap((entry) => {
      const thread = entry.found[rank]
      return thread ? [threadHit(entry.account, thread, false)] : []
    })
    if (atRank.length === 0) break
    ranked.push(...atRank.filter((hit) => !exactIds.has(hit.card.ref.id)))
  }
  const hits = [...exactHits, ...ranked].slice(0, request.take)
  const sources = ordered.map((entry) => ({ label: entry.account.label, state: entry.state }))
  return ordered.every((entry) => entry.state === 'searched')
    ? { state: 'searched', hits, sources }
    : { state: 'partial', reason: 'some_sources', hits, sources }
}

/**
 * The connected-mail generator for one person in their selected team. Each
 * request's viewer is the reader; `uoaTeamRoles` are the request's own
 * admitted team roles, which decide a shared mailbox's live membership.
 */
export const createConnectedMailSearchGenerator = (
  prisma: PrismaClient,
  reader: Pick<Actor, 'uoaTeamRoles'>,
  deps: Omit<ConnectedMailDeps, 'externalMailRead' | 'sharedGmailHistory' | 'authorizeSharedMailboxRead'>,
  options: ConnectedMailSearchOptions = {},
): EntitySearchGenerator<'mail_thread'> => ({
  kind: 'mail_thread',
  authority: 'remote',
  usesQueryVector: false,
  search: async (request) => searchConnectedMail(prisma, { ...request.viewer, uoaTeamRoles: reader.uoaTeamRoles },
    deps, options, request),
})
