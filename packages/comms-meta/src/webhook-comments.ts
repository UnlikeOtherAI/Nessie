import type { MetaProvider } from './client.js'
import { arrayOf, isRecord, stringOf } from './json.js'

/**
 * One public comment event from a webhook delivery: a Facebook Page's `feed`
 * change whose item is a comment, or an Instagram account's `comments` change
 * (docs/plans/2026-09-28-comms/event-triggers.md §8). Instagram delivers new
 * comments only: an edit or a removal there is not learned until a reply to
 * the comment is refused.
 */
export type MetaCommentEvent = {
  provider: MetaProvider
  /** The Page id or the Instagram account id the delivery is for. */
  accountId: string
  verb: 'add' | 'edited' | 'remove' | 'hide' | 'unhide'
  /** The Facebook post (`<page>_<post>`) or the Instagram media. */
  postId: string
  commentId: string
  /** The comment this one answers; null for a comment on the post itself. */
  parentCommentId: string | null
  /** Who wrote it. `id` is empty when Meta named nobody (a removal or a hide may not). */
  author: { id: string; name: string | null }
  /** Empty for a removal and for a verb that carries no text. */
  text: string
  /** The post's public address, when Meta sent one that is a web address. */
  permalink: string | null
  /** ISO, from the change's own time, else the delivery's. */
  occurredAt: string
}

const VERBS = new Set<MetaCommentEvent['verb']>(['add', 'edited', 'remove', 'hide', 'unhide'])

/** Graph ids of posts and comments: digits, or two runs of digits joined by one underscore. */
const COMMENT_GRAPH_ID = /^\d{1,40}(_\d{1,40})?$/

const idOf = (value: unknown): string | null => {
  const id = stringOf(value)
  return id && COMMENT_GRAPH_ID.test(id) ? id : null
}

/** Past this a number is milliseconds rather than seconds: 2001-09-09 in milliseconds, year 33658 in seconds. */
const MILLISECONDS_FROM = 1e12

/** A Meta change time: Unix seconds (or milliseconds), or an ISO string with a `+0000` offset. */
const changeInstant = (value: unknown): string | null => {
  const date = typeof value === 'number' && Number.isFinite(value) && value > 0
    ? new Date(value >= MILLISECONDS_FROM ? value : value * 1000)
    : typeof value === 'string'
      ? new Date(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
      : null
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : null
}

const MAX_PERMALINK = 2_000

/** A post's address only when it is an https web address of a sane length. */
const permalinkOf = (value: unknown): string | null => {
  const text = stringOf(value)
  if (!text || text.length > MAX_PERMALINK) return null
  try {
    return new URL(text).protocol === 'https:' ? text : null
  } catch {
    return null
  }
}

const authorOf = (from: unknown, nameKey: 'name' | 'username'): MetaCommentEvent['author'] => {
  if (!isRecord(from)) return { id: '', name: null }
  const id = stringOf(from.id)
  return { id: id && /^\d{1,40}$/.test(id) ? id : '', name: stringOf(from[nameKey]) }
}

const facebookComment = (accountId: string, entryTime: unknown, value: unknown): MetaCommentEvent | null => {
  if (!isRecord(value) || value.item !== 'comment') return null
  const verb = stringOf(value.verb)
  const postId = idOf(value.post_id)
  const commentId = idOf(value.comment_id)
  const occurredAt = changeInstant(value.created_time) ?? changeInstant(entryTime)
  if (!verb || !VERBS.has(verb as MetaCommentEvent['verb']) || !postId || !commentId || !occurredAt) return null
  // A comment on the post names the post as its parent; a reply names the comment.
  const parent = idOf(value.parent_id)
  const post = isRecord(value.post) ? value.post : null
  return {
    provider: 'facebook',
    accountId,
    verb: verb as MetaCommentEvent['verb'],
    postId,
    commentId,
    parentCommentId: parent && parent !== postId ? parent : null,
    author: authorOf(value.from, 'name'),
    text: verb !== 'remove' && typeof value.message === 'string' ? value.message : '',
    permalink: permalinkOf(post?.permalink_url),
    occurredAt,
  }
}

const instagramComment = (accountId: string, entryTime: unknown, value: unknown): MetaCommentEvent | null => {
  if (!isRecord(value)) return null
  const commentId = idOf(value.id)
  const postId = isRecord(value.media) ? idOf(value.media.id) : null
  const occurredAt = changeInstant(value.created_time) ?? changeInstant(entryTime)
  if (!commentId || !postId || !occurredAt) return null
  return {
    provider: 'instagram',
    accountId,
    verb: 'add',
    postId,
    commentId,
    parentCommentId: idOf(value.parent_id),
    author: authorOf(value.from, 'username'),
    text: typeof value.text === 'string' ? value.text : '',
    permalink: null,
    occurredAt,
  }
}

/**
 * Every comment event in a delivery, in delivery order: a Page's `feed`
 * changes whose `item` is `comment`, and an Instagram account's `comments`
 * changes. Anything else — a post, a reaction, a mention, a field this does
 * not know, an id that is not a Graph id, a shape that is not Meta's — yields
 * nothing. It never throws.
 */
export const normalizeMetaCommentWebhook = (body: unknown): MetaCommentEvent[] => {
  if (!isRecord(body)) return []
  const provider = body.object === 'page' ? 'facebook' : body.object === 'instagram' ? 'instagram' : null
  if (!provider) return []
  const field = provider === 'facebook' ? 'feed' : 'comments'
  const events: MetaCommentEvent[] = []
  for (const entry of arrayOf(body.entry)) {
    if (!isRecord(entry)) continue
    const accountId = stringOf(entry.id)
    if (!accountId || !/^\d{1,40}$/.test(accountId)) continue
    for (const change of arrayOf(entry.changes)) {
      if (!isRecord(change) || change.field !== field) continue
      const event = provider === 'facebook'
        ? facebookComment(accountId, entry.time, change.value)
        : instagramComment(accountId, entry.time, change.value)
      if (event) events.push(event)
    }
  }
  return events
}
