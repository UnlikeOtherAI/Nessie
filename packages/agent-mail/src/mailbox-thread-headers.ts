import { createHash } from 'node:crypto'

import type { EmailClassification } from './classification.js'
import type { ImapSession } from './imap.js'
import { imapAttachmentParts, type ImapBodyPart } from './imap-bodystructure.js'
import { uidWindowEndingAt, withinUidWindow } from './imap-uid-window.js'
import type { MailboxUidRange } from './mailbox-mail-window.js'
import { parseInboundEmail } from './mime.js'
import {
  mailboxThreadToken,
  mailboxThreadRootDigest,
  type ParsedMailboxThreadToken,
} from './mailbox-thread-token.js'
import {
  MAX_ADDRESS_CHARS,
  bounded,
  summarize,
  type MailboxClientOptions,
  type MailboxSummary,
} from './mailbox-client.js'

/**
 * The structural half of a connected IMAP thread: which headers make one
 * conversation, and which UIDs are its members. The list, the reader and the
 * organise actions share it, so a thread is mutated exactly as it is shown.
 */

export const HEADER_WINDOW_LIMIT = 100
/** The open reader never asks IMAP to identify or fetch an unbounded thread. */
export const MAX_THREAD_DETAIL_UIDS = 500
const MAX_THREAD_DISCOVERY_WINDOWS = 20

export const mailboxHeaderWindow = (uids: number[], windowOffset: number): number[] =>
  uids.slice(windowOffset, windowOffset + HEADER_WINDOW_LIMIT)

/** Keep every native THREAD group visible before fetching optional older members. */
export const nativeThreadHeaderUids = (groups: number[][]): number[] => {
  const newest = groups.map((group) => Math.max(...group)).filter(Number.isSafeInteger)
  const selected = new Set(newest)
  const remaining = groups.flat().filter((uid) => !selected.has(uid))
    .sort((left, right) => right - left)
  return [...newest, ...remaining].slice(0, HEADER_WINDOW_LIMIT)
}

/** The first UID in an RFC 5256 group is its stable root/seed. */
export const nativeThreadSeedUids = (groups: number[][]): number[] =>
  groups.flatMap((group) => group[0] === undefined ? [] : [group[0]])
    .filter((uid): uid is number => Number.isSafeInteger(uid) && uid > 0)

/** Keep a stable seed available for authentication without widening the detail read. */
export const boundedThreadDetailUids = (uids: number[], seedUid: number): number[] => {
  const newest = [...new Set(uids)].sort((left, right) => right - left)
  const bounded = newest.slice(0, MAX_THREAD_DETAIL_UIDS)
  if (!bounded.includes(seedUid) && Number.isSafeInteger(seedUid) && seedUid > 0) {
    bounded[MAX_THREAD_DETAIL_UIDS - 1] = seedUid
  }
  return [...new Set(bounded)]
}

export type MailboxThreadHeader = MailboxSummary & {
  classification?: EmailClassification
  arrivedAt?: string | null
  bodyStructure?: ImapBodyPart[]
  cc: string[]
  replyTo?: string | null
  inReplyTo: string | null
  references: string[]
  replyReferences?: string[]
  snippet: string
  hasAttachments: boolean
  unread: boolean
  flagged?: boolean
  /** `\Answered`. */
  replied?: boolean
  /** The `$Forwarded` keyword. */
  forwarded?: boolean
  /** `\Draft` or `\Deleted`: never shown to an external reader. */
  draftOrDeleted?: boolean
}

const hasFlag = (flags: readonly string[], flag: string): boolean =>
  flags.some((candidate) => candidate.toUpperCase() === flag)

const summarizeThreadHeader = async (
  uid: number,
  raw: Buffer,
  flags: readonly string[],
  bodyStructure: ImapBodyPart[],
  arrivedAt?: string | null,
): Promise<MailboxThreadHeader> => {
  const parsed = await parseInboundEmail(raw)
  return {
    ...summarize(uid, parsed),
    bodyStructure,
    classification: parsed.classification,
    arrivedAt: arrivedAt ?? null,
    cc: parsed.ccAddresses.map((address) => bounded(address, MAX_ADDRESS_CHARS)).slice(0, 100),
    replyTo: bounded(parsed.replyToAddresses.join(', '), MAX_ADDRESS_CHARS) || null,
    hasAttachments: imapAttachmentParts(bodyStructure).length > 0,
    inReplyTo: parsed.inReplyTo,
    references: parsed.references,
    replyReferences: parsed.replyReferences,
    snippet: bounded(parsed.snippet, MAX_ADDRESS_CHARS),
    unread: !hasFlag(flags, '\\SEEN'),
    flagged: hasFlag(flags, '\\FLAGGED'),
    replied: hasFlag(flags, '\\ANSWERED'),
    forwarded: hasFlag(flags, '$FORWARDED'),
    draftOrDeleted: hasFlag(flags, '\\DRAFT') || hasFlag(flags, '\\DELETED'),
  }
}

/** An external reader's corpus: delivered mail only, filtered before any grouping or projection. */
export const admittedHeaders = (headers: MailboxThreadHeader[], options: MailboxClientOptions): MailboxThreadHeader[] =>
  options.externalReader ? headers.filter((header) => !header.draftOrDeleted) : headers

export const fetchThreadHeaders = async (session: ImapSession, uids: number[]): Promise<MailboxThreadHeader[]> => {
  const headers: MailboxThreadHeader[] = []
  // A FETCH command retains each response until its tagged completion. Keep the
  // header window in small batches so a hostile header cannot multiply memory.
  for (let start = 0; start < uids.length; start += 20) {
    const batch = await session.fetchMessages(uids.slice(start, start + 20))
    for (const message of batch) {
      headers.push(await summarizeThreadHeader(
        message.uid, message.raw, message.flags, message.bodyStructure, message.internalDate,
      ))
    }
  }
  return headers
}

export const threadHeaders = (
  headers: MailboxThreadHeader[], accountId: string, folder: string, uidValidity: number | null,
  tokenSecret: string,
) => {
  const parent = new Map<string, string>()
  const byMessageId = new Map(headers.flatMap((header) =>
    header.messageId ? [[header.messageId, header.messageId] as const] : []))
  for (const header of headers) {
    if (!header.messageId) continue
    const candidate = [header.inReplyTo, ...header.references].reverse()
      .find((id): id is string => Boolean(id && byMessageId.has(id)))
    if (candidate) parent.set(header.messageId, candidate)
  }
  const rootOf = (header: MailboxThreadHeader): string | null => {
    // References are normalized by parseInboundEmail. The first is the
    // structural root even when this bounded window does not include it.
    let root = header.references[0] ?? header.inReplyTo ?? header.messageId
    const visited = new Set<string>()
    while (root && parent.has(root) && !visited.has(root)) {
      visited.add(root)
      root = parent.get(root) ?? null
    }
    return root
  }
  const groups = new Map<string, { members: MailboxThreadHeader[]; root: string | null }>()
  for (const header of headers) {
    const root = rootOf(header)
    const key = createHash('sha256').update([accountId, root ?? `uid:${header.uid}`].join('\u0000')).digest('base64url')
    const group = groups.get(key) ?? { members: [], root }
    group.members.push(header)
    groups.set(key, group)
  }
  return [...groups.values()].map((group) => {
    const members = group.members.sort((left, right) => right.uid - left.uid)
    const seed = members.find((member) => member.messageId === group.root)
      ?? [...members].sort((left, right) => left.uid - right.uid)[0]
    return {
      id: mailboxThreadToken({
        accountId, folder, rootMessageId: group.root, uid: seed?.uid ?? 0, uidValidity,
      }, tokenSecret),
      members,
      root: group.root,
    }
  })
}

export const stableFallbackSeed = (
  group: { members: MailboxThreadHeader[]; root: string | null },
): MailboxThreadHeader | null => {
  const presentRoot = group.members.find((member) => member.messageId === group.root)
  if (presentRoot) return presentRoot
  // Never turn a bounded list window into an unbounded Message-ID search. A
  // visible member remains a signed seed; its structural root stays in the
  // token digest and is re-derived from its live References on open.
  return [...group.members].sort((left, right) => left.uid - right.uid)[0] ?? null
}

export const validateMailboxThreadMembers = (
  token: ParsedMailboxThreadToken,
  headers: MailboxThreadHeader[],
  tokenSecret: string,
): MailboxThreadHeader[] | null => {
  const seededGroup = threadHeaders(headers, token.accountId, token.folder, token.uidValidity, tokenSecret)
    .find((group) => group.members.some((member) => member.uid === token.seedUid))
  if (!seededGroup) return null
  const seed = seededGroup.members.find((member) => member.uid === token.seedUid)
  return seed && mailboxThreadRootDigest({
    rootMessageId: seededGroup.root,
    uid: token.seedUid,
    uidValidity: token.uidValidity,
  }) === token.rootDigest ? seededGroup.members : null
}

/** The structural root a message names, even when that root is not in view. */
export const mailboxThreadRootOf = (header: MailboxThreadHeader): string | null =>
  header.references[0] ?? header.inReplyTo ?? header.messageId

/**
 * One bounded scan for the members of several threads.
 *
 * Some providers neither index these headers for SEARCH nor preserve their
 * relationships in THREAD. Use the same live structural headers as the list:
 * a UID-only search is bounded even when no related mail is found.
 */
export const discoverThreadHeadersByRoot = async (
  session: ImapSession,
  rootMessageIds: readonly string[],
  uidNext: number,
  uidRange?: MailboxUidRange,
): Promise<{ capped: boolean; byRoot: Map<string, MailboxThreadHeader[]> }> => {
  const byRoot = new Map<string, MailboxThreadHeader[]>(rootMessageIds.map((root) => [root, []]))
  const incomplete = (): boolean => [...byRoot.values()].some((members) => members.length < MAX_THREAD_DETAIL_UIDS)
  let upper = Math.min(uidNext, uidRange?.uidUntil ?? uidNext) - 1
  const lowerBound = uidRange?.uidFrom ?? 1
  let windows = 0
  while (upper >= lowerBound && windows < MAX_THREAD_DISCOVERY_WINDOWS && incomplete()) {
    const window = uidWindowEndingAt(upper)
    if (!window) break
    window.lower = Math.max(window.lower, lowerBound)
    const found = await session.searchUids(withinUidWindow(['ALL'], window))
    const candidates = [...new Set(found.filter((uid) => uid >= window.lower && uid <= window.upper))]
      .sort((left, right) => right - left)
      .slice(0, HEADER_WINDOW_LIMIT)
    const headers = await fetchThreadHeaders(session, candidates)
    for (const header of headers.sort((left, right) => right.uid - left.uid)) {
      if (!candidates.includes(header.uid)) continue
      const named = new Set([header.messageId, header.inReplyTo, ...header.references])
      for (const [root, members] of byRoot) {
        if (named.has(root) && members.length < MAX_THREAD_DETAIL_UIDS) members.push(header)
      }
    }
    upper = window.lower - 1
    windows += 1
  }
  return {
    byRoot,
    capped: upper >= lowerBound || [...byRoot.values()].some((members) => members.length === MAX_THREAD_DETAIL_UIDS),
  }
}

export const discoverRelatedThreadUids = async (
  session: ImapSession,
  rootMessageId: string,
  uidNext: number,
  uidRange?: MailboxUidRange,
): Promise<{ capped: boolean; uids: number[] }> => {
  const found = await discoverThreadHeadersByRoot(session, [rootMessageId], uidNext, uidRange)
  return { capped: found.capped, uids: [...new Set(found.byRoot.get(rootMessageId)?.map((header) => header.uid))] }
}
