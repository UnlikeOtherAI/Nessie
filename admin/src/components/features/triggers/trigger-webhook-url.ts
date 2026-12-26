import { triggerWebhookPath } from '@nessie/schemas'

import { getBaseUrl } from '../../../lib/api-base-url'
import type { AgentTriggerRecord } from '../../../lib/api-client'

/** The full address another service calls: the shared one, or a signed trigger's own. */
export const triggerWebhookUrl = (signedTriggerId?: string): string =>
  (getBaseUrl() || window.location.origin.replace(/\/$/, '')) + triggerWebhookPath(signedTriggerId)

/** Sentry and any other signed sender call the trigger's own address; a bearer key names its trigger itself. */
export const callsOwnAddress = (
  trigger: Pick<AgentTriggerRecord, 'config' | 'hasWebhookSigningSecret' | 'type'>,
): boolean => (trigger.type === 'webhook' && trigger.config?.sentry != null)
  || trigger.hasWebhookSigningSecret === true
