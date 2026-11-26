import type { WsEventMap, WsScope } from '@nessie/schemas'
import type { RouteDeps } from '../routes/types.js'

/** The committed preference is authoritative. Sockets only tell recipients which read to repeat. */
export async function announceAppearance(
  hub: RouteDeps['realtimeHub'], scope: WsScope, source: WsEventMap['appearance.updated']['source'],
) {
  try {
    await hub.publishWs([scope], { event: 'appearance.updated', data: { source } })
  } catch {
    console.warn('[appearance] Could not announce the saved change', { source })
  }
}
