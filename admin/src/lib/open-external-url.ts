import { isDesktopApp } from './desktop'
import { isReactNativeWebView, readNativeShellInfo } from './native-shell'

type NativeShellWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
}

export type ExternalUrlDispatch = 'browser' | 'desktop' | 'mobile'

export type ExternalUrlDispatchDeps = {
  isDesktop: () => boolean
  isMobile: () => boolean
  openDesktopUrl: (url: string) => Promise<void>
  postMobileMessage: (message: string) => void
  supportsNativeAuthorizationAcknowledgement?: () => boolean
  prepareNativeAuthorizationAcknowledgement?: (
    requestId: string,
    timeoutMs: number,
  ) => { promise: Promise<'opened' | 'failed'>; cancel: () => void }
  createRequestId?: () => string
}

export type ExternalAuthorizationDispatchOptions = {
  requireMobileAcknowledgement?: boolean
}

export type NativeAuthorizationOpenErrorCode = 'failed' | 'unconfirmed' | 'unsupported'

export class NativeAuthorizationOpenError extends Error {
  constructor(readonly code: NativeAuthorizationOpenErrorCode) {
    super(code)
    this.name = 'NativeAuthorizationOpenError'
  }
}

export const NATIVE_AUTHORIZATION_ACK_TIMEOUT_MS = 10_000

export const prepareNativeAuthorizationAcknowledgement = (
  requestId: string,
  timeoutMs: number,
  host: Pick<Window, 'addEventListener' | 'removeEventListener' | 'setTimeout' | 'clearTimeout'> = window,
): { promise: Promise<'opened' | 'failed'>; cancel: () => void } => {
  let timeout: number | undefined
  let settled = false
  let resolveResult: ((outcome: 'opened' | 'failed') => void) | undefined
  let rejectResult: ((error: Error) => void) | undefined
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail
    if (!detail || typeof detail !== 'object') return
    const result = detail as { requestId?: unknown; outcome?: unknown }
    if (result.requestId !== requestId) return
    if (result.outcome !== 'opened' && result.outcome !== 'failed') return
    settled = true
    cleanup()
    if (result.outcome === 'opened') resolveResult?.('opened')
    else rejectResult?.(new NativeAuthorizationOpenError('failed'))
  }
  const cleanup = (): void => {
    host.removeEventListener('nessie:native-connector-authorization-result', listener)
    if (timeout !== undefined) host.clearTimeout(timeout)
  }
  const promise = new Promise<'opened' | 'failed'>((resolve, reject) => {
    resolveResult = resolve
    rejectResult = reject
    host.addEventListener('nessie:native-connector-authorization-result', listener)
    timeout = host.setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      reject(new NativeAuthorizationOpenError('unconfirmed'))
    }, timeoutMs)
  })
  return { promise, cancel: cleanup }
}

/** Whether an admin shell, rather than the browser, owns external navigation. */
export const usesExternalUrlShell = (): boolean => isDesktopApp() || isReactNativeWebView()

/**
 * Routes external call links through a native shell when one owns the browser.
 * A browser result intentionally leaves navigation to the real anchor click.
 */
export const dispatchExternalUrl = async (
  url: string,
  deps: ExternalUrlDispatchDeps,
): Promise<ExternalUrlDispatch> => {
  if (deps.isDesktop()) {
    await deps.openDesktopUrl(url)
    return 'desktop'
  }
  if (deps.isMobile()) {
    deps.postMobileMessage(JSON.stringify({ type: 'nessie:open-external', url }))
    return 'mobile'
  }
  return 'browser'
}

const openDesktopUrl = async (url: string): Promise<void> => {
  const { openUrl } = await import('@tauri-apps/plugin-opener')
  await openUrl(url)
}

const postMobileMessage = (message: string): void => {
  ;(window as NativeShellWindow).ReactNativeWebView?.postMessage(message)
}

/**
 * Opens an external URL from an admin shell. Regular browsers receive
 * `'browser'` so callers keep the action as a real noopener anchor click.
 */
export const openExternalUrl = (url: string): Promise<ExternalUrlDispatch> =>
  dispatchExternalUrl(url, {
    isDesktop: isDesktopApp,
    isMobile: isReactNativeWebView,
    openDesktopUrl,
    postMobileMessage,
  })

/**
 * Opens an authorization page outside a native shell without navigating its
 * persistent WebView away from Nessie. The mobile half re-validates the HTTPS
 * target before handing it to the operating system browser.
 *
 * Unlike {@link openExternalUrl}, this is for sign-in/consent pages, not call
 * links. Call URLs stay on their restricted native bridge.
 */
export const dispatchExternalAuthorizationUrl = async (
  authorizationUrl: string,
  deps: ExternalUrlDispatchDeps,
  options: ExternalAuthorizationDispatchOptions = {},
): Promise<ExternalUrlDispatch> => {
  if (deps.isDesktop()) {
    await deps.openDesktopUrl(authorizationUrl)
    return 'desktop'
  }
  if (deps.isMobile()) {
    if (options.requireMobileAcknowledgement) {
      if (!deps.supportsNativeAuthorizationAcknowledgement?.()
        || !deps.prepareNativeAuthorizationAcknowledgement) {
        throw new NativeAuthorizationOpenError('unsupported')
      }
      const requestId = deps.createRequestId?.() ?? crypto.randomUUID()
      const acknowledgement = deps.prepareNativeAuthorizationAcknowledgement(
        requestId,
        NATIVE_AUTHORIZATION_ACK_TIMEOUT_MS,
      )
      try {
        deps.postMobileMessage(JSON.stringify({
          authorizationUrl,
          requestId,
          type: 'nessie:connector-authorization',
        }))
        const outcome = await acknowledgement.promise
        if (outcome !== 'opened') throw new NativeAuthorizationOpenError('failed')
      } catch (error) {
        acknowledgement.cancel()
        if (error instanceof NativeAuthorizationOpenError) throw error
        throw new NativeAuthorizationOpenError('failed')
      }
    } else {
      deps.postMobileMessage(JSON.stringify({
        authorizationUrl,
        type: 'nessie:connector-authorization',
      }))
    }
    return 'mobile'
  }
  return 'browser'
}

/** Shared hosted sign-in, consent and payment flow; the server validates its target. */
export const openExternalAuthorizationUrl = (
  url: string,
  options: ExternalAuthorizationDispatchOptions = {},
): Promise<ExternalUrlDispatch> =>
  dispatchExternalAuthorizationUrl(url, {
    isDesktop: isDesktopApp,
    isMobile: isReactNativeWebView,
    openDesktopUrl,
    postMobileMessage,
    supportsNativeAuthorizationAcknowledgement: () =>
      readNativeShellInfo()?.connectorAuthorizationAcknowledgement === true,
    prepareNativeAuthorizationAcknowledgement,
  }, options)

/** Browser half of the shared authorization handoff; native shells use the dispatcher above. */
export const assignExternalAuthorizationUrl = (url: string): void => {
  const target = new URL(url)
  if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('Invalid external authorization URL')
  }
  window.location.assign(target.href)
}
