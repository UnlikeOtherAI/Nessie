import { ApiClientError } from '@nessie/client-core'
import { browserCloudText } from './browser-cloud-text'

export type LiveViewRecovery = 'idle' | 'loading' | 'retryable' | 'terminal' | 'denied'

export const recoveryForLiveViewError = (
  error: unknown,
): Extract<LiveViewRecovery, 'denied' | 'terminal' | 'retryable'> => {
  if (error instanceof ApiClientError) {
    if (error.status === 401 || error.status === 403) return 'denied'
    if (error.status === 404 || error.status === 410) return 'terminal'
  }
  return 'retryable'
}

export const liveViewStatusLabel = (status: string): string => {
  const key = status === 'allocating' ? 'recovery.status.allocating'
    : status === 'active' ? 'recovery.status.active'
      : status === 'releasing' ? 'recovery.status.releasing'
        : status === 'released' ? 'recovery.status.released'
          : status === 'failed' ? 'recovery.status.failed'
            : status === 'unknown' ? 'recovery.status.unknown' : 'recovery.status.loading'
  return browserCloudText(key)
}

export const liveViewRecoveryMessage = (recovery: LiveViewRecovery): string | null => {
  if (recovery === 'denied') {
    return browserCloudText('recovery.denied')
  }
  if (recovery === 'terminal') {
    return browserCloudText('recovery.terminal')
  }
  return null
}

/**
 * Browserbase Live View emits this when its own connection drops. The event
 * must belong to the iframe we rendered: the provider origin is shared by
 * more than one potential frame in an application window.
 */
export const isCurrentLiveViewDisconnect = (
  event: Pick<MessageEvent<unknown>, 'data' | 'origin' | 'source'>,
  frameOrigin: string | null,
  frameWindow: Window | null | undefined,
): boolean => {
  if (!frameOrigin || event.origin !== frameOrigin || event.source !== frameWindow) return false
  return event.data === 'browserbase-disconnected'
}
