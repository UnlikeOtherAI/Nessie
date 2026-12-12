import { isReactNativeWebView, readNativeShellInfo } from './native-shell'

export class DocumentLinkShareError extends Error {
  constructor(readonly code: 'unsupported' | 'failed') { super(code) }
}

/** Called directly from the person's tap to preserve browser user activation. */
export const shareDocumentLink = async (title: string, url: string, signal?: AbortSignal): Promise<'shared' | 'copied' | 'dismissed'> => {
  if (isReactNativeWebView()) {
    if (!readNativeShellInfo()?.linkShare) throw new DocumentLinkShareError('unsupported')
    const host = window as Window & { ReactNativeWebView?: { postMessage: (value: string) => void } }
    const bridge = host.ReactNativeWebView
    if (!bridge) throw new DocumentLinkShareError('failed')
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const eventName = 'nessie:native-link-share-result'
      const cleanup = (): void => {
        window.removeEventListener(eventName, receive)
        signal?.removeEventListener('abort', abort)
        clearTimeout(timeout)
      }
      const abort = (): void => { cleanup(); reject(new DOMException('Sharing retired', 'AbortError')) }
      const receive = (event: Event): void => {
        const result = (event as CustomEvent<{ id?: string; outcome?: string }>).detail
        if (result?.id !== id || !['opened', 'dismissed', 'failed'].includes(result.outcome ?? '')) return
        cleanup()
        if (result.outcome === 'failed') reject(new DocumentLinkShareError('failed'))
        else resolve(result.outcome === 'dismissed' ? 'dismissed' : 'shared')
      }
      const timeout = setTimeout(() => { cleanup(); reject(new DocumentLinkShareError('failed')) }, 300_000)
      window.addEventListener(eventName, receive)
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) { abort(); return }
      try { bridge.postMessage(JSON.stringify({ type: 'nessie:share-link', id, title: title.slice(0, 500), url })) }
      catch (error) { cleanup(); reject(error) }
    })
  }
  if (navigator.share) {
    try { await navigator.share({ title, url }); return 'shared' }
    catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'dismissed'
      throw error
    }
  }
  await navigator.clipboard.writeText(url)
  return 'copied'
}
