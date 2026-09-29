import type { MetaCallContext, MetaProvider } from './client.js'
import { MetaGraphError } from './errors.js'
import { graphRequest } from './graph-request.js'
import { isRecord, stringOf } from './json.js'

/**
 * Answering and hiding public comments through the Graph API
 * (docs/plans/2026-09-28-comms/event-triggers.md §8). Every call goes through
 * `graphRequest`, so the Page token travels only in the Authorization header,
 * and a thrown error is a `MetaGraphError` built from Meta's numbers alone.
 */

/**
 * The permissions reading and answering comments needs, per provider, beyond
 * messaging's. A connection whose granted scopes lack them is asked to
 * reconnect rather than refused by Meta at the first reply.
 */
export const META_COMMENT_SCOPES: Readonly<Record<MetaProvider, readonly string[]>> = {
  facebook: ['pages_read_user_content', 'pages_manage_engagement'],
  instagram: ['instagram_manage_comments'],
}

/** A post or comment id: digits, or two runs joined by one underscore; anything else would change the path. */
export const commentGraphId = (value: string): string => {
  if (!/^\d{1,40}(_\d{1,40})?$/.test(value)) throw new MetaGraphError({ code: 'PROVIDER_REJECTED' })
  return value
}

/**
 * One public reply under a comment, as the account. Facebook:
 * `POST /{comment-id}/comments`; Instagram: `POST /{ig-comment-id}/replies`.
 * Meta answering without the new comment's id leaves the outcome unknown.
 */
export const replyToComment = async (
  { config, fetchImpl }: MetaCallContext,
  input: { provider: MetaProvider; commentId: string; pageToken: string; text: string },
): Promise<{ commentId: string }> => {
  const edge = input.provider === 'facebook' ? 'comments' : 'replies'
  const body = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST',
    path: `/${commentGraphId(input.commentId)}/${edge}`,
    token: input.pageToken,
    json: { message: input.text },
  })
  const commentId = isRecord(body) ? stringOf(body.id) : null
  if (!commentId) throw new MetaGraphError({ code: 'DELIVERY_UNKNOWN', httpStatus: 200 })
  return { commentId }
}

/**
 * Hide a comment from the post's public view, or show it again. Facebook:
 * `POST /{comment-id}` with `is_hidden`; Instagram: `POST /{ig-comment-id}`
 * with `hide`.
 */
export const setCommentHidden = async (
  { config, fetchImpl }: MetaCallContext,
  input: { provider: MetaProvider; commentId: string; pageToken: string; hidden: boolean },
): Promise<void> => {
  const body = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST',
    path: `/${commentGraphId(input.commentId)}`,
    token: input.pageToken,
    json: input.provider === 'facebook' ? { is_hidden: input.hidden } : { hide: input.hidden },
  })
  if (!isRecord(body) || body.success !== true) throw new MetaGraphError({ code: 'PROVIDER_REJECTED' })
}
