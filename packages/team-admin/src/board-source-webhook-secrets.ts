import type { WebhookRequest, WebhookSecrets } from '@nessie/board-sources'
import { AT_REST_SECRET_PURPOSE, type EncryptionKeyRingInput, openSecret } from '@nessie/runtime'

export const webhookCallbackUrl = (publicApiUrl: string, provider: string, token: string): string =>
  `${publicApiUrl}/api/board-sources/webhooks/${provider}/${token}`

/** Shared registration context; decrypted signing material never leaves this call's consumer. */
export const boardSourceWebhookSecrets = (
  deps: { encryptionSecret: EncryptionKeyRingInput; publicApiUrl: string | null },
  source: { webhookTokenHash: string | null; webhookSecretCiphertext: string | null },
  request: WebhookRequest,
): WebhookSecrets => ({
  ...(source.webhookTokenHash ? { tokenHash: source.webhookTokenHash } : {}),
  ...(source.webhookSecretCiphertext ? {
    signingSecret: openSecret(deps.encryptionSecret, source.webhookSecretCiphertext,
      AT_REST_SECRET_PURPOSE.boardSourceWebhook),
  } : {}),
  ...(deps.publicApiUrl && request.token ? {
    callbackUrl: webhookCallbackUrl(deps.publicApiUrl, request.provider, request.token),
  } : {}),
})
