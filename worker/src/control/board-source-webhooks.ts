import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/runtime'
import { resolveBoardSourceAdapter } from '@nessie/board-sources'
import { claimHealthTransition } from './board-source-health.js'
import type { BoardSourceSyncDeps } from './board-source-sync-types.js'

export const ensureBoardSourceWebhook = async (
  deps: BoardSourceSyncDeps,
  adapter: ReturnType<typeof resolveBoardSourceAdapter>,
  context: Parameters<typeof adapter.ensureWebhook>[0],
  source: { id: string; webhookExternalId: string | null },
  container: Record<string, unknown>,
): Promise<void> => {
  if (source.webhookExternalId) return
  const token = randomUUID()
  try {
    const registration = await adapter.ensureWebhook(
      context,
      container,
      buildWebhookCallback(deps, adapter.provider, token),
    )
    // Null is the provider declining, not a failure; polling still covers the board.
    if (!registration) return
    await deps.prisma.boardSource.update({
      where: { id: source.id },
      data: {
        webhookExternalId: registration.externalId,
        webhookExpiresAt: registration.expiresAt ? new Date(registration.expiresAt) : null,
        // Store only the hash; the token lives in the URL the provider holds.
        webhookTokenHash: createHash('sha256').update(token).digest('hex'),
        webhookSecretCiphertext: registration.signingSecret
          ? sealSecret(
            deps.encryptionSecret,
            registration.signingSecret,
            AT_REST_SECRET_PURPOSE.boardSourceWebhook,
          )
          : null,
      },
    })
  } catch {
    // Polling remains available, so registration failure is a health signal, not a sync failure.
    await claimHealthTransition(deps.prisma, source.id, {
      state: 'misconfigured',
      reason: 'WEBHOOK_REGISTRATION_FAILED',
    })
  }
}

export const buildWebhookCallback = (
  deps: Pick<BoardSourceSyncDeps, 'publicApiUrl'>,
  provider: string,
  token: string,
): { url: string; token: string; secret: string } => ({
  url: webhookCallbackUrl(deps.publicApiUrl ?? '', provider, token),
  token,
  secret: randomBytes(32).toString('hex'),
})

/** The single canonical callback URL spelling shared with verification. */
export const webhookCallbackUrl = (
  publicApiUrl: string,
  provider: string,
  token: string,
): string => `${publicApiUrl}/api/board-sources/webhooks/${provider}/${token}`

