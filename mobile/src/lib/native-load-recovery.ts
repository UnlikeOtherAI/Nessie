/** Timing out exposes Retry, but a slow, still-current document can finish.
 * A transport error or replacement ends that document's right to report ready. */
export type NativeDocument = 'loading' | 'timed-out' | 'failed' | 'replaced' | 'booted'

export const documentAfterSignal = (
  state: NativeDocument,
  signal: 'timeout' | 'error' | 'route',
): NativeDocument => {
  if (state === 'failed' || state === 'replaced') return state
  if (signal === 'error') return 'failed'
  if (signal === 'route') return 'booted'
  return state === 'loading' ? 'timed-out' : state
}

export type NativeLoadState = 'loading' | 'ready' | 'unavailable' | 'retrying'

export type NativeLoadEvent = 'start' | 'boot' | 'fail' | 'retry'

/** Keep recovery visible until the admin acknowledges a usable document. */
export const reduceNativeLoadState = (state: NativeLoadState, event: NativeLoadEvent): NativeLoadState => {
  switch (event) {
    case 'boot': return 'ready'
    case 'fail': return 'unavailable'
    case 'retry': return state === 'unavailable' || state === 'retrying' ? 'retrying' : 'loading'
    case 'start': return state === 'unavailable' || state === 'retrying' ? 'retrying' : 'loading'
  }
}

/**
 * How long to wait before the app asks for the page again by itself. A document that failed is asked for
 * soon. One that is only slow is still on its way, so each attempt gets more time than the last.
 */
export const nativeRetryDelay = (document: NativeDocument, attempts: number): number =>
  document === 'timed-out' ? Math.min(240_000, 60_000 * 2 ** attempts) : Math.min(30_000, 2_000 * 2 ** attempts)

/** HTTP errors for images/frames must not replace a working app. */
export const isMainDocumentHttpError = (failedUrl: string, loadingUrl: string | null): boolean =>
  loadingUrl !== null && failedUrl.split('#')[0] === loadingUrl.split('#')[0]

/** WebKit cancels superseded navigation with -999; that is not a connection failure. */
export const isCancelledNativeLoad = (code: number): boolean => code === -999
