import type { BoardSource } from '@prisma/client'
import { resolveBoardSourceAdapter } from '@nessie/board-sources'
import { isBoardSourceCredentialError, loadBoardSourceConnectionContext } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

export const webhookRemovalSelect = {
  connectionId: true, container: true, provider: true, webhookExternalId: true,
} as const

type WebhookSource = Pick<BoardSource, keyof typeof webhookRemovalSelect>

/** Best effort: a revoked credential must not prevent local disconnection. */
export const unregisterBoardSourceWebhook = async (
  deps: { prisma: PrismaClient; encryptionKeyRing: EncryptionKeyRingInput },
  source: WebhookSource | null,
): Promise<void> => {
  if (!source?.webhookExternalId) return
  try {
    const adapter = resolveBoardSourceAdapter(source.provider)
    if (!adapter.removeWebhook) return
    const context = await loadBoardSourceConnectionContext(deps.prisma, source.connectionId, deps.encryptionKeyRing)
    if (isBoardSourceCredentialError(context)) return
    await adapter.removeWebhook(context, source.container as Record<string, unknown>, source.webhookExternalId)
  } catch {
    // The removed source rejects further callbacks even if its provider is offline.
  }
}
