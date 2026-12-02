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
  const read = (key: string) => prisma.messageCardText.findFirst({
    where: { key, leaseToken: null, expiresAt: { gt: new Date() } },
    select: { text: true },
  })

  const generateOnce = async (
    { key, messageId }: CardTextCacheKey,
    generate: () => Promise<string | null>,
  ): Promise<CachedText> => {
    const cached = await read(key)
    if (cached) return cached
    const leaseToken = randomUUID()
    const claims = await prisma.$queryRaw<Array<{ key: string }>>`
      INSERT INTO message_card_texts (key, message_id, lease_token, expires_at)
      VALUES (${key}, ${messageId}::uuid, ${leaseToken}::uuid, NOW() + ${LEASE_MS} * INTERVAL '1 millisecond')
      ON CONFLICT (key) DO UPDATE
      SET lease_token = EXCLUDED.lease_token, expires_at = EXCLUDED.expires_at, text = NULL
      WHERE message_card_texts.expires_at <= NOW()
      RETURNING key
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
      DELETE FROM message_card_texts
      WHERE key IN (SELECT key FROM message_card_texts WHERE expires_at <= NOW()
                    ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED)
    `
    const text = await generate()
    const updated = await prisma.messageCardText.updateMany({
      where: { key, leaseToken, expiresAt: { gt: new Date() } },
      data: { text, leaseToken: null, expiresAt: new Date(Date.now() + (text ? CACHE_MS : RETRY_MS)) },
    })
    return { text: updated.count === 1 ? text : null }
  }

  return { generateOnce }
}
