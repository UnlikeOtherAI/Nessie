import { NativeKelpieCapabilitySchema, type KelpieHostSession, type NativeKelpieMessage } from '@nessie/schemas'
import { isDesktopApp } from './desktop'
import { invokeDesktop } from './desktop-invoke'
import { isReactNativeWebView } from './native-shell'

type KelpieWindow = Window & {
  __nessieNativeKelpie?: { protocolVersion?: unknown; nonce?: unknown }
  __nessieNativeKelpieLocalBrowser?: unknown
  __nessieNativeKelpiePresentation?: unknown
  __nessieNativeKelpieStandby?: unknown
  ReactNativeWebView?: { postMessage: (data: string) => void }
}
let client: { nonce: string; id: string } | null = null
let standby: { nonce: string; subject: string; installationId: string } | null = null
export const rememberNativeKelpieInstallation = (value: typeof standby): void => { standby = value }
export const nativeKelpieInstallationId = (subject?: string | null): string | undefined =>
  standby && standby.nonce === nativeKelpieNonce() && standby.subject === subject ? standby.installationId : undefined
export const nativeKelpieClientId = (): string | null => {
  const nonce = nativeKelpieNonce()
  if (!nonce) return null
  const info = NativeKelpieCapabilitySchema.safeParse((window as KelpieWindow).__nessieNativeKelpiePresentation)
  if (!nonce || !info.success || info.data.nonce !== nonce) return null
  if (client?.nonce !== nonce) client = { nonce, id: crypto.randomUUID() }
  return client.id
}

// Capture when composing the durable attempt. A retry keeps this document even after a reload.
export const nativeBrowserContext = (subject?: string | null) => {
  const nativeBrowserClientId = nativeKelpieClientId()
  if (!nativeBrowserClientId) return {}
  const installation = nativeKelpieInstallationId(subject)
  return { nativeBrowserClientId, ...(installation ? { nativeBrowserInstallationId: installation.toLowerCase() } : {}) }
}

export const NATIVE_KELPIE_OPEN_EVENT = 'nessie:kelpie-open'
export const NATIVE_KELPIE_REQUEST_EVENT = 'nessie:kelpie-host-request'
export const NATIVE_KELPIE_RESULT_EVENT = 'nessie:kelpie-result'

export const nativeKelpieNonce = (): string | null => {
  if (typeof window === 'undefined' || (!isDesktopApp() && !isReactNativeWebView())) return null
  const info = NativeKelpieCapabilitySchema.safeParse((window as KelpieWindow).__nessieNativeKelpie)
  return info.success ? info.data.nonce : null
}

export const nativeKelpieSupportsLocalBrowser = (): boolean => {
  const nonce = nativeKelpieNonce()
  if (!nonce) return false
  const local = NativeKelpieCapabilitySchema.safeParse((window as KelpieWindow).__nessieNativeKelpieLocalBrowser)
  return local.success && local.data.nonce === nonce
}

export const nativeKelpieSupportsStandby = (): boolean => {
  const nonce = nativeKelpieNonce()
  if (!nonce || !isDesktopApp()) return false
  const info = NativeKelpieCapabilitySchema.safeParse((window as KelpieWindow).__nessieNativeKelpieStandby)
  return info.success && info.data.nonce === nonce
}

/** Acknowledgement means the native controller/window was actually presented. */
export const sendNativeKelpie = async (message: NativeKelpieMessage): Promise<void> => {
  if (message.nonce !== nativeKelpieNonce()) throw new Error('Native browser unavailable')
  if (isDesktopApp()) { await invokeDesktop('desktop_kelpie', { message }); return }
  const target = (window as KelpieWindow).ReactNativeWebView
  if (!target) throw new Error('Native browser unavailable')
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => { clearTimeout(timeout); window.removeEventListener(NATIVE_KELPIE_RESULT_EVENT, result) }
    const result = (event: Event) => {
      const value = (event as CustomEvent).detail
      if (value?.requestId !== message.requestId || value?.nonce !== message.nonce) return
      cleanup()
      if (value.ok === true) resolve(); else reject(new Error('Native browser unavailable'))
    }
    const timeout = setTimeout(() => { cleanup(); reject(new Error('Native browser timed out')) }, 20_000)
    window.addEventListener(NATIVE_KELPIE_RESULT_EVENT, result)
    target.postMessage(JSON.stringify(message))
  })
}
export const publishNativeKelpieGrant = (action: 'open' | 'session' | 'authorize', grant: KelpieHostSession,
  requestId: string = crypto.randomUUID()): Promise<void> => {
  const nonce = nativeKelpieNonce()
  if (!nonce) return Promise.reject(new Error('Native browser unavailable'))
  return sendNativeKelpie({ type: 'nessie:kelpie', protocolVersion: 1, action, nonce, requestId, grant })
}
export const retireNativeKelpie = (): void => {
  const nonce = nativeKelpieNonce()
  if (!nonce) return
  void sendNativeKelpie({ type: 'nessie:kelpie', protocolVersion: 1, action: 'retire',
    nonce, requestId: crypto.randomUUID() }).catch(() => undefined)
}

export const requestOpenNativeKelpie = (): Promise<void> => new Promise((resolve, reject) => {
  const event = new CustomEvent(NATIVE_KELPIE_OPEN_EVENT, { cancelable: true,
    detail: { complete: (error?: unknown) => error ? reject(error) : resolve() } })
  window.dispatchEvent(event)
  if (!event.defaultPrevented) reject(new Error('Native browser unavailable'))
})

/** Resolves only after local presentation and verified remote authorization. */
export const requestConnectNativeKelpie = (): Promise<string> => new Promise((resolve, reject) => {
  if (!nativeKelpieClientId()) { reject(new Error('Native browser unavailable')); return }
  const event = new CustomEvent(NATIVE_KELPIE_OPEN_EVENT, { cancelable: true, detail: {
    requireConnection: true, complete: (error?: unknown, installationId?: string) => {
      if (error) reject(error)
      else if (installationId) resolve(installationId)
      else reject(new Error('Native browser connection unavailable'))
    },
  } })
  window.dispatchEvent(event)
  if (!event.defaultPrevented) reject(new Error('Native browser unavailable'))
})
