import {
  SUPERVISOR_CONCERN_DELIVER_TOPIC,
  SUPERVISOR_CONCERN_PUSH_TOPIC,
  SupervisorConcernDeliverJobPayloadSchema,
  SupervisorConcernPushJobPayloadSchema,
} from '@nessie/schemas'
import { deliverSupervisorConcern } from '@nessie/team-admin'

import { handleSupervisorConcernPush } from './control/supervisor-concern-push.js'
import { resolveWebPushCredentials } from './control/web-push-credentials.js'
import type { WorkerIntegrationSubscriptionDeps } from './worker-runtime-types.js'

/**
 * Tell a supervisor (docs/standards/safeguarding-review.md): a run's
 * completion recorded a concern and queued its delivery; delivery writes the
 * team's admins' bell rows, and each row queues its ring.
 */
export const registerWorkerSupervisionSubscriptions = (
  deps: Pick<WorkerIntegrationSubscriptionDeps, 'humanAuthorityAdmission' | 'personDisplays' | 'abortSignal'
    | 'config' | 'encryptionKeyRing' | 'prisma' | 'subscribe'>,
): void => {
  const webPush = resolveWebPushCredentials(deps.config.webPush)
  deps.subscribe(
    SUPERVISOR_CONCERN_DELIVER_TOPIC,
    async (job) => {
      await deliverSupervisorConcern(deps.prisma, SupervisorConcernDeliverJobPayloadSchema.parse(job.payload))
    },
    { signal: deps.abortSignal },
  )
  deps.subscribe(
    SUPERVISOR_CONCERN_PUSH_TOPIC,
    async (job) => {
      await handleSupervisorConcernPush({
        prisma: deps.prisma,
        encryptionKeyRing: deps.encryptionKeyRing,
        humanAuthorityAdmission: deps.humanAuthorityAdmission,
        personDisplays: deps.personDisplays,
        ...(webPush.status === 'configured' ? { webPush: webPush.credentials } : {}),
      }, SupervisorConcernPushJobPayloadSchema.parse(job.payload))
    },
    { signal: deps.abortSignal },
  )
}
