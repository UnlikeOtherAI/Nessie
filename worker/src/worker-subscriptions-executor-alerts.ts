import { EXECUTOR_SESSION_ALERT_TOPIC, ExecutorSessionAlertJobPayloadSchema } from '@nessie/schemas'

import { handleExecutorSessionAlertPush } from './control/executor-session-alert-push.js'
import { resolveWebPushCredentials } from './control/web-push-credentials.js'
import type { WorkerIntegrationSubscriptionDeps } from './worker-runtime-types.js'

/**
 * A coding session's alerts (docs/executor-protocol/live-sessions.md): the API
 * wrote the bell row when the computer reported the transition and queued
 * this; it rings the owner's devices.
 */
export const registerWorkerExecutorAlertSubscriptions = (
  deps: Pick<WorkerIntegrationSubscriptionDeps, 'humanAuthorityAdmission' | 'personDisplays' | 'abortSignal'
    | 'config' | 'encryptionKeyRing' | 'prisma' | 'subscribe'>,
): void => {
  const webPush = resolveWebPushCredentials(deps.config.webPush)
  deps.subscribe(
    EXECUTOR_SESSION_ALERT_TOPIC,
    async (job) => {
      await handleExecutorSessionAlertPush({
        prisma: deps.prisma,
        encryptionKeyRing: deps.encryptionKeyRing,
        humanAuthorityAdmission: deps.humanAuthorityAdmission,
        personDisplays: deps.personDisplays,
        ...(webPush.status === 'configured' ? { webPush: webPush.credentials } : {}),
      }, ExecutorSessionAlertJobPayloadSchema.parse(job.payload))
    },
    { signal: deps.abortSignal },
  )
}
