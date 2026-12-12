import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import type { PrismaClient } from '@prisma/client'

const LEASE_MS = 20_000
const WAIT_MS = 12_000
const CACHE_MS = 60 * 60 * 1_000
const RETRY_MS = 30_000

type CachedText = { text: string | null }
type CardTextCacheKey = { key: string; messageId: string }

/** A short-lived Postgres lease coalesces fleet-wide requests without holding a
 * transaction open during inference. The lease token fences late completions. */
export const createCardTextCache = (prisma: PrismaClient) => {
  const read = async (key: string): Promise<CachedText | null> => {
    const row = await prisma.ephemeralAuthToken.findUnique({
      where: { kind_lookupKey: { kind: 'message_card_text', lookupKey: key } },
      select: { payload: true, expiresAt: true },
    })
    if (!row || row.expiresAt <= new Date()) return null
    const payload = (row.payload ?? {}) as { leaseToken?: string | null; text?: string | null }
    if (payload.leaseToken !== null && payload.leaseToken !== undefined) return null
    return { text: payload.text ?? null }
  }

  const generateOnce = async (
    { key, messageId }: CardTextCacheKey,
    generate: () => Promise<string | null>,
  ): Promise<CachedText> => {
    const cached = await read(key)
    if (cached) return cached
    const leaseToken = randomUUID()
    const claimPayload = JSON.stringify({ leaseToken, text: null })
    const claims = await prisma.$queryRaw<Array<{ key: string }>>`
      INSERT INTO ephemeral_auth_tokens (id, kind, lookup_key, subject_id, payload, expires_at, created_at)
      VALUES (gen_random_uuid(), 'message_card_text', ${key}, ${messageId}, ${claimPayload}::jsonb, NOW() + ${LEASE_MS} * INTERVAL '1 millisecond', NOW())
      ON CONFLICT (kind, lookup_key) DO UPDATE
      SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at
      WHERE ephemeral_auth_tokens.expires_at <= NOW()
      RETURNING lookup_key AS key
    `
    if (!claims.length) {
      const deadline = Date.now() + WAIT_MS
      while (Date.now() < deadline) {
        const winner = await read(key)
        if (winner) return winner
        await setTimeout(350)
      }
      return { text: null }
    }

    await prisma.$executeRaw`
      DELETE FROM ephemeral_auth_tokens
      WHERE id IN (SELECT id FROM ephemeral_auth_tokens WHERE kind = 'message_card_text' AND expires_at <= NOW()
                    ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED)
    `
    const text = await generate()
    const finalPayload = JSON.stringify({ leaseToken: null, text })
    const ttlMs = text ? CACHE_MS : RETRY_MS
    const updated = await prisma.$executeRaw`
      UPDATE ephemeral_auth_tokens
      SET payload = ${finalPayload}::jsonb, expires_at = NOW() + ${ttlMs} * INTERVAL '1 millisecond'
      WHERE kind = 'message_card_text'
        AND lookup_key = ${key}
        AND payload->>'leaseToken' = ${leaseToken}
        AND expires_at > NOW()
    `
    return { text: updated === 1 ? text : null }
  }

  return { generateOnce }
}
