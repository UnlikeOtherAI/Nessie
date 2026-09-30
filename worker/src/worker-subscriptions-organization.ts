import {
  AUTOMATIC_MEMBERSHIP_PROVISION_TOPIC,
  AUTOMATIC_MEMBERSHIP_RECONCILE_TOPIC,
  AUTOMATIC_MEMBERSHIP_REVALIDATE_TOPIC,
} from '@nessie/schemas'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'

/** Identity ticks carry no product payload or current interactive identity. */
export const registerOrganizationSubscriptions = (deps: WorkerCoreSubscriptionDeps): void => {
  if (!deps.config.automaticMembership.enabled) return
  for (const topic of [AUTOMATIC_MEMBERSHIP_PROVISION_TOPIC, AUTOMATIC_MEMBERSHIP_RECONCILE_TOPIC]) {
    deps.subscribeControlTick(topic, async () => deps.controlServices.membershipReconciliationResume(), {
      signal: deps.abortSignal,
    })
  }
  deps.subscribeControlTick(AUTOMATIC_MEMBERSHIP_REVALIDATE_TOPIC,
    async () => deps.controlServices.membershipDomainRevalidate(), { signal: deps.abortSignal })
}
