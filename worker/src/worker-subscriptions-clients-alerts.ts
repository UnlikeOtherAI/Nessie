import { COMMS_ATTENTION_ALERT_TOPIC, CommsAttentionAlertJobPayloadSchema } from '@nessie/schemas'

import { handleCommsAttentionAlert } from './control/comms-attention-alerts.js'
import { resolveWebPushCredentials } from './control/web-push-credentials.js'
import type { WorkerIntegrationSubscriptionDeps } from './worker-runtime-types.js'

/**
 * Clients' attention alerts: a channel that needs reconnecting, an agent that
 * asked for help, automatic replies that were paused. Whoever claimed the
 * transition queued the job; this writes the bell rows and rings the devices.
 */
export const registerWorkerClientsAlertSubscriptions = (
  deps: Pick<WorkerIntegrationSubscriptionDeps, 'humanAuthorityAdmission' | 'personDisplays' | 'abortSignal' | 'config' | 'encryptionKeyRing' | 'prisma' | 'subscribe'>,
): void => {
  const { abortSignal, config, encryptionKeyRing, prisma, subscribe } = deps
  // The core subscriptions already warned once if this configuration is invalid.
  const webPush = resolveWebPushCredentials(config.webPush)

  subscribe(
    COMMS_ATTENTION_ALERT_TOPIC,
    async (job) => {
      await handleCommsAttentionAlert(
        {
          prisma,
        humanAuthorityAdmission: deps.humanAuthorityAdmission,
        personDisplays: deps.personDisplays,
          encryptionKeyRing,
          ...(webPush.status === 'configured' ? { webPush: webPush.credentials } : {}),
        },
        CommsAttentionAlertJobPayloadSchema.parse(job.payload),
      )
    },
    { signal: abortSignal },
  )
}
