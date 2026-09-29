import { createHash } from 'node:crypto'

import { z } from 'zod'

/*
 * What pins a Clients reply to what the agent read
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §4 "The reply token").
 * The token is base64url JSON of the conversation, its stream, the newest
 * customer message, and the revision and send fence at the read. It is not a
 * secret and carries no authority: `clients_reply` re-resolves the run's reach
 * and re-checks every value against the database. It exists so the answer
 * survives a resumed run and an approval wait with no state kept in the worker.
 */

const ReplyTokenSchema = z.object({
  c: z.string().uuid(),
  s: z.string().uuid(),
  m: z.string().uuid(),
  r: z.number().int().positive(),
  f: z.number().int().positive(),
}).strict()

export type ClientsReplyToken = z.infer<typeof ReplyTokenSchema>

export const encodeClientsReplyToken = (token: ClientsReplyToken): string =>
  Buffer.from(JSON.stringify(ReplyTokenSchema.parse(token)), 'utf8').toString('base64url')

/** The token's fields, or null for anything that is not a token this worker wrote. */
export const decodeClientsReplyToken = (value: unknown): ClientsReplyToken | null => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1_000) return null
  try {
    const parsed = ReplyTokenSchema.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/**
 * The send key of one `clients_reply` call: a UUID built from the SHA-256 of
 * the run and its tool call, so a replayed run that re-issues the same call
 * finds the same outbound row and never sends a second message.
 */
export const clientsReplySendKey = (runId: string, toolCallId: string): string => {
  const bytes = createHash('sha256')
    .update('nessie:clients_reply:v1\0')
    .update(`${runId}:${toolCallId}`)
    .digest()
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
