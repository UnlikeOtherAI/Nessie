import { useLayoutEffect } from 'react'
import { announce, hostWindow } from './browser/window'
import type { HostEvent } from './browser/events'

/** The names `admin/src/lib/native-kelpie.ts` asks under. */
const OPEN = 'nessie:kelpie-open'
/** Says there is a browser to open. It names no binding: only the core talks to Kelpie. */
const CAPABILITY = { protocolVersion: 1, nonce: '00000000-0000-4000-8000-000000000001' }

type OpenRequest = { complete(error?: unknown): void }

/** Lets the Accounts screen's "Open browser on this device" reach the core's Kelpie host. */
export const useOfferedBrowser = (browser: { open(): Promise<void> } | null): void => {
  useLayoutEffect(() => {
    if (!browser) return
    const open = (event: HostEvent): void => {
      const request = (event as HostEvent & { detail: OpenRequest }).detail
      event.preventDefault()
      browser.open().then(() => request.complete(), (error: unknown) => request.complete(error))
    }
    Object.assign(hostWindow, { __nessieNativeKelpie: CAPABILITY })
    hostWindow.addEventListener(OPEN, open)
    announce('nessie:native-shell-info')
    return () => {
      hostWindow.removeEventListener(OPEN, open)
      Object.assign(hostWindow, { __nessieNativeKelpie: undefined })
    }
  }, [browser])
}
