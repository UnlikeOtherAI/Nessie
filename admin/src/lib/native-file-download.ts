import { isReactNativeWebView, readNativeShellInfo } from './native-shell'

const CHUNK_BYTES = 192 * 1024
export const NATIVE_FILE_MAX_BYTES = 64 * 1024 * 1024
const RESULT_EVENT = 'nessie:native-file-export-result'

export class NativeFileDownloadError extends Error {
  constructor(readonly code: 'unsupported' | 'too-large' | 'failed' | 'unconfirmed') {
    super(code)
    this.name = 'NativeFileDownloadError'
  }
}

type FileExportWindow = Window & { ReactNativeWebView?: { postMessage: (data: string) => void } }

export const usesNativeFileDownload = (): boolean => {
  if (!isReactNativeWebView()) return false
  if (readNativeShellInfo()?.fileExport !== true) throw new NativeFileDownloadError('unsupported')
  return true
}

/** Bound native bytes while reading, including chunked responses without Content-Length. */
export const readNativeDownloadBlob = async (response: Response): Promise<Blob> => {
  if (Number(response.headers.get('content-length')) > NATIVE_FILE_MAX_BYTES) {
    await response.body?.cancel()
    throw new NativeFileDownloadError('too-large')
  }
  if (!response.body) return response.blob()
  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > NATIVE_FILE_MAX_BYTES) {
        await reader.cancel()
        throw new NativeFileDownloadError('too-large')
      }
      chunks.push(value)
    }
    return new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' })
  } finally { reader.releaseLock() }
}

/** Authentication stays in fetch; the shell receives bounded file bytes, never URLs or credentials. */
export const downloadNativeFile = async (
  blob: Blob,
  filename: string,
  signal: AbortSignal,
): Promise<boolean> => {
  if (!usesNativeFileDownload()) return false
  if (blob.size > NATIVE_FILE_MAX_BYTES) throw new NativeFileDownloadError('too-large')
  const host = window as FileExportWindow
  const id = crypto.randomUUID()
  const post = (message: Record<string, unknown>): void => {
    host.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:file-export', id, ...message }))
  }
  const check = (): void => { signal.throwIfAborted() }
  const request = (message: Record<string, unknown>, step: number): Promise<void> => new Promise((resolve, reject) => {
    const cleanup = (): void => {
      host.removeEventListener(RESULT_EVENT, receive)
      signal.removeEventListener('abort', abort)
      host.clearTimeout(timeout)
    }
    const abort = (): void => { cleanup(); reject(new DOMException('The content context changed', 'AbortError')) }
    const receive = (event: Event): void => {
      const result = (event as CustomEvent<{ id?: unknown; step?: unknown; outcome?: unknown }>).detail
      if (result?.id !== id || result.step !== step) return
      const expected = message.action === 'finish' ? 'finished' : 'ready'
      if (result.outcome !== expected && result.outcome !== 'failed') return
      cleanup()
      if (result.outcome === 'failed') reject(new NativeFileDownloadError('failed'))
      else resolve()
    }
    const timeout = host.setTimeout(() => {
      cleanup()
      reject(new NativeFileDownloadError('unconfirmed'))
    }, message.action === 'finish' ? 300_000 : 15_000)
    host.addEventListener(RESULT_EVENT, receive)
    signal.addEventListener('abort', abort, { once: true })
    try { check(); post({ ...message, step }) } catch (error) { cleanup(); reject(error) }
  })
  try {
    check()
    await request({
      action: 'begin', filename, mimeType: blob.type.split(';')[0] || 'application/octet-stream', size: blob.size,
    }, 0)
    let step = 1
    for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
      const bytes = new Uint8Array(await blob.slice(offset, offset + CHUNK_BYTES).arrayBuffer())
      check()
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      await request({ action: 'chunk', base64: btoa(binary) }, step++)
    }
    check()
    await request({ action: 'finish' }, step)
    check()
    return true
  } finally {
    post({ action: 'cancel' })
  }
}
