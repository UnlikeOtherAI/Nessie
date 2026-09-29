import type { QueryClient } from '@tanstack/react-query'
import { DEEP_CRM_PRODUCT_SLUG, type IntegrationProductUpdatedEvent } from '@nessie/schemas'
import { DEEP_CRM_DEPENDENT_KEY_PREFIXES } from './deep-crm-hooks'

/**
 * `integration.product.updated` — a team's DeepCRM changed since the page
 * loaded: the CRM choice turned it on or off, somebody pressed Refresh or Sync
 * as me, or the six-hourly sweep read a new build or a new health
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md step 7). The frame
 * is content-free — a product slug and a team id, on the organisation lane —
 * so an open Access tab or app page reads its DeepCRM again, and that read is
 * the entitlement check. Handled once, in the shell's socket
 * (`facades/agents/realtime.ts`).
 */
export const INTEGRATION_PRODUCT_UPDATED_EVENT = 'integration.product.updated'

/** Pure so the decision is testable without a socket: another product's change reads nothing again. */
export const deepCrmReadsAfterProductUpdate = (
  event: IntegrationProductUpdatedEvent,
): ReadonlyArray<readonly string[]> =>
  event.productSlug === DEEP_CRM_PRODUCT_SLUG ? DEEP_CRM_DEPENDENT_KEY_PREFIXES : []

export const invalidateAfterProductUpdate = (
  queryClient: QueryClient,
  event: IntegrationProductUpdatedEvent,
): void => {
  for (const queryKey of deepCrmReadsAfterProductUpdate(event)) {
    void queryClient.invalidateQueries({ queryKey })
  }
}
