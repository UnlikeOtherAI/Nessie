import type { WebhookSecrets } from '@nessie/board-sources'
import { AT_REST_SECRET_PURPOSE, openSecret, type EncryptionKeyRingInput } from '@nessie/runtime'

/**
 * The one place a board-source webhook callback URL is spelled. Trello signs
 * `body + callbackURL`, so verification rebuilds this from the delivery's own
 * token rather than storing a second copy that could drift.
 */
export const webhookCallbackUrl = (
  publicApiUrl: string,
  provider: string,
  token: string,
): string => `${publicApiUrl}/api/board-sources/webhooks/${provider}/${token}`

/**
 * Resolve the verification secrets for one board source's webhook delivery,
 * shared between synchronous API ingress verification and worker processing.
 */
export const buildBoardSourceWebhookSecrets = (
  deps: { encryptionSecret?: EncryptionKeyRingInput; publicApiUrl?: string },
  source: { webhookTokenHash: string | null; webhookSecretCiphertext: string | null },
  delivery: { provider: string; token?: string },
): WebhookSecrets => ({
  ...(source.webhookTokenHash ? { tokenHash: source.webhookTokenHash } : {}),
  ...(source.webhookSecretCiphertext && deps.encryptionSecret
    ? {
        signingSecret: openSecret(
          deps.encryptionSecret,
          source.webhookSecretCiphertext,
          AT_REST_SECRET_PURPOSE.boardSourceWebhook,
        ),
      }
    : {}),
  ...(deps.publicApiUrl && delivery.token
    ? { callbackUrl: webhookCallbackUrl(deps.publicApiUrl, delivery.provider, delivery.token) }
    : {}),
})
