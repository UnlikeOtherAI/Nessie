import type { PgListener } from './pg-listener.js'
import { invalidateUoaLiveCaches } from './uoa-live-cache.js'

export const applyUoaRealtimeInvalidation = (organizationId: unknown): void => {
  if (organizationId === null) invalidateUoaLiveCaches()
  else if (typeof organizationId === 'string' && organizationId.length > 0) invalidateUoaLiveCaches(organizationId)
}

/** Standalone workers share their queue listener and need only the UOA control messages. */
export const subscribeUoaRealtimeInvalidations = (listener: PgListener, channel: string): void => {
  listener.subscribe(channel, (payload) => {
    let notification: { kind?: unknown; uoa?: { organizationId?: unknown } } | null
    try { notification = JSON.parse(payload) } catch { return }
    if (notification?.kind === 'uoa') applyUoaRealtimeInvalidation(notification.uoa?.organizationId)
  }, {
    // NOTIFY does not replay messages lost while disconnected.
    onReconnect: () => invalidateUoaLiveCaches(),
  })
}
