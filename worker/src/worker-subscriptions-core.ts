import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'
import { registerTaskSetWorker } from './task-sets/register.js'
import { registerRunSubscriptions } from './worker-subscriptions-runs.js'
import { registerNotificationSubscriptions } from './worker-subscriptions-notifications.js'
import { registerKnowledgeSubscriptions } from './worker-subscriptions-knowledge.js'
import { registerOrganizationSubscriptions } from './worker-subscriptions-organization.js'
import { registerAutomationSubscriptions } from './worker-subscriptions-automation.js'

export const registerWorkerCoreSubscriptions = (
  deps: WorkerCoreSubscriptionDeps,
): { automaticMembershipEnabled: boolean; stop: () => void } => {
  registerTaskSetWorker(deps)
  registerRunSubscriptions(deps)
  registerNotificationSubscriptions(deps)
  const knowledge = registerKnowledgeSubscriptions(deps)
  registerOrganizationSubscriptions(deps)
  registerAutomationSubscriptions(deps)
  return { automaticMembershipEnabled: deps.config.automaticMembership.enabled, stop: knowledge.stop }
}
