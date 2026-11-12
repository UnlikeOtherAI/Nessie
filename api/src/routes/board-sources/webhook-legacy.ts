import type { Prisma } from '@prisma/client'
import type { WebhookRequest } from '@nessie/board-sources'
import { BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC } from '@nessie/schemas'

/** Preserve original admission when an already queued delivery is retried after upgrade. */
export const legacyWebhookEpochs = async (
  tx: Prisma.TransactionClient, key: string, request: WebhookRequest,
): Promise<Record<string, string> | null> => {
  const root = await tx.queueJob.findUnique({ where: { idempotencyKey: key }, select: { payload: true } })
  const matches = (value: Prisma.JsonValue): value is Prisma.JsonObject => !!value && !Array.isArray(value)
    && typeof value === 'object' && value.provider === request.provider && value.rawBody === request.rawBody
    && (value.token ?? undefined) === request.token
  if (!root || !matches(root.payload)) return null
  const epochs: Record<string, string> = {}
  const capture = (payload: Prisma.JsonObject) => {
    const value = payload.sourceEpochs
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    for (const [id, epoch] of Object.entries(value)) if (typeof epoch === 'string') epochs[id] = epoch
  }
  capture(root.payload)
  let after: string | undefined
  for (;;) {
    const pages = await tx.queueJob.findMany({ where: {
      topic: BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC,
      // Prisma's startsWith uses LIKE; escape provider-controlled wildcards.
      idempotencyKey: { startsWith: `${key.replace(/[\\%_]/g, '\\$&')}:after:` },
      ...(after ? { id: { gt: after } } : {}),
    }, orderBy: { id: 'asc' }, take: 100, select: { id: true, payload: true } })
    for (const page of pages) if (matches(page.payload)) capture(page.payload)
    if (pages.length < 100) return epochs
    after = pages.at(-1)!.id
  }
}
