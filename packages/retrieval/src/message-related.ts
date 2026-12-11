import { MESSAGE_PRESENTS_LINK, type EntityCard } from '@nessie/schemas'

import type { SearchViewer } from './entity-search-types.js'
import {
  admitted, cardFor, MESSAGE_CARD_FROM, MESSAGE_CARD_SELECT, Params,
  type MessageCardRow, type MessageSearchScope, type SqlReader,
} from './messages.js'

/**
 * "Presented in": the messages that present a ticket
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md).
 *
 * One statement. The message admission is the search's own (`admitted`: the
 * organisation, the selected team, the rooms in the viewer's reach, a live
 * non-system message, no disclosure basis at all), so a room, a private
 * conversation or a withheld message the viewer may not read is absent before
 * the ordering and the limit, never counted, and cannot make the page's extra
 * row. The stored edge is an index, not an authority: the message's live
 * metadata must still name the ticket, so an edit that dropped it takes the
 * message out of the answer even before the projection catches up.
 *
 * The ticket is the seed; its admission is the ticket owner's and has been
 * decided by the caller.
 */

export type PresentingMessageRow = { card: EntityCard<'message'>; position: string }

const POSITION = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_([0-9a-f-]{36})$/i

const toIso = (value: Date | string): string => (value instanceof Date ? value : new Date(value)).toISOString()

export const readMessagesPresentingTicket = async (
  db: SqlReader,
  viewer: SearchViewer,
  scope: MessageSearchScope,
  query: { ticketId: string; take: number; after: string | null },
): Promise<PresentingMessageRow[]> => {
  if (scope.threads.channelIds.length === 0) return []
  const params = new Params()
  const where = admitted(params, viewer, scope)
  const ticket = params.add(query.ticketId)
  const ticketText = params.add(query.ticketId)
  const position = query.after === null ? null : POSITION.exec(query.after)
  // A position this read did not hand out starts nowhere: an empty page, never a silent restart.
  if (query.after !== null && !position) return []
  const afterClause = position
    ? `AND (m.created_at, m.id) < (${params.add(position[1])}::timestamp, ${params.add(position[2])}::uuid)`
    : ''
  const { rows } = await db.query(`SELECT ${MESSAGE_CARD_SELECT}
    FROM ${MESSAGE_CARD_FROM}
    JOIN entity_links l ON l.source_kind = 'message' AND l.source_id = m.id
      AND l.link_type = ${params.add(MESSAGE_PRESENTS_LINK.id)} AND l.to_kind = 'ticket'
      AND l.to_id = ${ticket}::uuid AND l.organization_id = c.organization_id
    WHERE ${where}
      AND (m.metadata @> jsonb_build_object('taskListPresentation',
             jsonb_build_object('taskIds', jsonb_build_array(${ticketText}::text)))
        OR m.metadata @> jsonb_build_object('taskPresentation', jsonb_build_object('taskId', ${ticketText}::text)))
      ${afterClause}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ${params.add(query.take)}`, params.values)
  const cards = rows as MessageCardRow[]
  const authorIds = [...new Set(cards.flatMap((row) => row.user_id ? [row.user_id] : []))]
  const authors = authorIds.length > 0 && scope.authorNames ? await scope.authorNames(authorIds) : new Map()
  return cards.map((row) => ({
    card: cardFor(row, false, [], authors).card as EntityCard<'message'>,
    position: `${toIso(row.created_at)}_${row.id}`,
  }))
}
