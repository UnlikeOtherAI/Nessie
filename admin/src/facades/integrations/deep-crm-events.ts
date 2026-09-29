import { useCallback } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { DEEP_CRM_PRODUCT_SLUG, IntegrationProductUpdatedEventSchema, type IntegrationProductUpdatedEvent } from '@nessie/schemas'
import type { SseFrame } from '../../lib/sse'
import { useEventStream } from '../realtime/event-stream'
import { DEEP_CRM_DEPENDENT_KEY_PREFIXES } from './deep-crm-hooks'

/**
 * `integration.product.updated` — a team's DeepCRM changed since the page
 * loaded: the CRM choice turned it on or off, somebody pressed Refresh or Sync
 * as me, or the six-hourly sweep read a new build or a new health
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md step 7). The frame
 * is content-free — a product slug and a team id — so an open Access tab or
 * app page reads its DeepCRM again, and that read is the entitlement check.
 *
 * It is published on the organisation lane, which the shell's activity socket
 * subscribes to (`facades/agents/realtime.ts` hands it here); the shell's one
 * event stream is read too (`useDeepCrmProductEvents`), so the frame redraws
 * the page on whichever of the two carries it. Reading it twice costs one
 * refetch, never a wrong screen.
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

/**
 * The event a stream frame carries, or null for any other frame or one that
 * does not parse (logged — a malformed frame must never break the stream).
 * The stream carries the WS envelope (`{ type, event, data, ts }`).
 */
export const productUpdateFromFrame = (frame: SseFrame): IntegrationProductUpdatedEvent | null => {
  if (frame.event !== INTEGRATION_PRODUCT_UPDATED_EVENT || !frame.data) return null
  let envelope: unknown
  try {
    envelope = JSON.parse(frame.data) as unknown
  } catch (error) {
    console.error('[deep-crm] ignored an unreadable integration.product.updated frame', error)
    return null
  }
  const data = envelope && typeof envelope === 'object' && 'data' in envelope
    ? (envelope as { data: unknown }).data
    : envelope
  const parsed = IntegrationProductUpdatedEventSchema.safeParse(data)
  if (!parsed.success) {
    console.error('[deep-crm] ignored a malformed integration.product.updated frame', parsed.error.flatten())
    return null
  }
  return parsed.data
}

/** Mount once, in `AdminShellLayout`: the event stream's half of the redraw. */
export const useDeepCrmProductEvents = (): void => {
  const queryClient = useQueryClient()
  const onFrame = useCallback((frame: SseFrame) => {
    const event = productUpdateFromFrame(frame)
    if (event) invalidateAfterProductUpdate(queryClient, event)
  }, [queryClient])
  useEventStream({ enabled: true, onFrame })
}
