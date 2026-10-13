import { createHash } from 'node:crypto'

import { z } from 'zod'

/*
 * What pins a Clients reply to what the agent read
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §4 "The reply token").
 * The token is a versioned receipt of the conversation, its stream, the newest
 * customer message, and the revision and send fence at the read. It is not a
 * secret and carries no authority: `clients_reply` re-resolves the access row
 * and re-checks every value against the database. It exists so the answer
 * survives a resumed run and an approval wait with no state kept in the worker.
 */

const ReplyTokenSchema = z.object({
  c: z.string().uuid(),
  s: z.string().uuid(),
  m: z.string().uuid(),
  r: z.number().int().positive(),
  f: z.number().int().positive(),
  /** Explicit reviewed email coverage; absent on unattended/latest-message receipts. */
  e: z.array(z.string().uuid()).min(1).max(200).optional(),
}).strict()

export type ClientsReplyToken = z.infer<typeof ReplyTokenSchema>

const REPLY_TOKEN_PREFIX = 'clients-reply:v1:'

export const encodeClientsReplyToken = (token: ClientsReplyToken): string => {
  const { c, s, m, r, f, e } = ReplyTokenSchema.parse(token)
  // Keep public UUIDs separated: an opaque base64 blob is correctly masked by
  // the shared credential scanner before tool output enters model context.
  return e ? `clients-reply:v2:${c}:${s}:${m}:${r}:${f}:${e.join(':')}`
    : `${REPLY_TOKEN_PREFIX}${c}:${s}:${m}:${r}:${f}`
}

/** The token's fields, or null for anything that is not a token this worker wrote. */
export const decodeClientsReplyToken = (value: unknown): ClientsReplyToken | null => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 11_000) return null
  try {
    if (value.startsWith('clients-reply:v2:')) {
      const [c, s, m, r, f, ...e] = value.slice('clients-reply:v2:'.length).split(':')
      const parsed = ReplyTokenSchema.safeParse({ c, s, m, r: Number(r), f: Number(f), e })
      return parsed.success && e.includes(m ?? '') && new Set(e).size === e.length
        && encodeClientsReplyToken(parsed.data) === value ? parsed.data : null
    }
    if (value.startsWith(REPLY_TOKEN_PREFIX)) {
      const parts = value.slice(REPLY_TOKEN_PREFIX.length).split(':')
      if (parts.length !== 5) return null
      const [c, s, m, r, f] = parts
      const parsed = ReplyTokenSchema.safeParse({ c, s, m, r: Number(r), f: Number(f) })
      return parsed.success && encodeClientsReplyToken(parsed.data) === value ? parsed.data : null
    }
    // Frozen approvals and crash checkpoints issued before v1 must remain
    // readable across a rollout. New reads never emit this opaque encoding.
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
