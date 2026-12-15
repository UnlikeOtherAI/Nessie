import { Prisma, type PrismaClient } from '@prisma/client'
import {
  COMMS_MESSAGE_PREVIEW_LENGTH,
  CommsAttachmentKindSchema,
  type CommsAttachmentKind,
  type CommsLatestMessage,
} from '@nessie/schemas'
import { emailPlainText } from '@nessie/agent-mail'
import { COMMS_ATTACHMENT_LABELS } from '@nessie/team-admin'

/**
 * The one message preview Clients draws: the Inbox list, the open
 * conversation's summary and the Dashboard's queue rows all read it here, so
 * a row can never say something the other surfaces would not
 * (docs/plans/2026-09-28-comms/inbox.md §6).
 */

/**
 * One line of plain text for a list row: whitespace collapsed and cut to the
 * preview limit on a whole character, so a row can never carry a message body.
 */
export const commsMessagePreview = (body: string): string => {
  const text = emailPlainText(body).replace(/\s+/gu, ' ').trim()
  if (text.length <= COMMS_MESSAGE_PREVIEW_LENGTH) return text
  let preview = ''
  for (const character of text) {
    if (preview.length + character.length > COMMS_MESSAGE_PREVIEW_LENGTH - 1) break
    preview += character
  }
  return `${preview.trimEnd()}…`
}

/**
 * How much of a body the preview query reads after stripping `<style>` blocks.
 * A stored email starts with `<style type="text/x-nessie-email">...` which can
 * exceed 2,000 characters on styled newsletters before reaching the first readable word.
 */
const PREVIEW_SOURCE_CHARACTERS = 16_000

type LatestRow = {
  conversation_id: string; kind: 'inbound' | 'outbound'; body: string; occurred_at: Date
  first_attachment: string | null
}

/** A row with no words is previewed by what it carried; the kind is read, never trusted. */
const attachmentOf = (row: LatestRow, preview: string): CommsAttachmentKind | null => {
  if (preview || row.first_attachment === null) return null
  const kind = CommsAttachmentKindSchema.safeParse(row.first_attachment)
  return kind.success ? kind.data : null
}

/**
 * The latest customer or staff message of each conversation, previewed.
 * Internal notes are never a preview. One `DISTINCT ON` read over the
 * `(conversation_id, occurred_at)` index serves any number of rows; a nested
 * Prisma `take` would load every message of every conversation to keep one.
 */
export const loadCommsLatestMessages = async (
  prisma: PrismaClient,
  conversationIds: readonly string[],
): Promise<Map<string, CommsLatestMessage>> => {
  if (conversationIds.length === 0) return new Map()
  const rows = await prisma.$queryRaw<LatestRow[]>(Prisma.sql`
    SELECT DISTINCT ON (conversation_id)
      conversation_id::text AS conversation_id,
      kind::text AS kind,
      left(regexp_replace(body, '<style\\b[^>]*>.*?(</style>|$)', ' ', 'gi'), ${PREVIEW_SOURCE_CHARACTERS}::int) AS body,
      occurred_at,
      attachment_summary -> 0 ->> 'kind' AS first_attachment
    FROM comms_messages
    WHERE conversation_id = ANY(${[...conversationIds]}::uuid[])
      AND kind IN ('inbound', 'outbound')
    ORDER BY conversation_id, occurred_at DESC, id DESC
  `)
  return new Map(rows.map((row) => {
    const words = commsMessagePreview(row.body)
    const attachment = attachmentOf(row, words)
    return [row.conversation_id, {
      kind: row.kind,
      // A message with no words reads as what it carried, "(Photo)"; the
      // kind travels beside it so a row can say it in the reader's language.
      preview: attachment ? `(${COMMS_ATTACHMENT_LABELS[attachment]})` : words,
      occurredAt: row.occurred_at.toISOString(),
      attachment,
    }]
  }))
}
