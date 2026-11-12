/** Bounded, reusable HTTP/2 transport for APNs. */
import { connect, constants, type ClientHttp2Session } from 'node:http2'
import type { ApnsTransport, Http2Request, Http2Response } from './transport.js'

const { HTTP2_HEADER_METHOD, HTTP2_HEADER_PATH, HTTP2_HEADER_STATUS } = constants

export type Http2ApnsTransportOptions = {
  connect?: (url: string) => ClientHttp2Session
  connectTimeoutMs?: number
  requestTimeoutMs?: number
  closeTimeoutMs?: number
}

class Http2ApnsTransport implements ApnsTransport {
  private session: ClientHttp2Session | null = null

  constructor(private readonly baseUrl: string, private readonly options: Http2ApnsTransportOptions) {}

  private destroy(session: ClientHttp2Session): void {
    if (this.session === session) this.session = null
    session.destroy()
  }

  private getSession(): ClientHttp2Session {
    if (this.session && !this.session.closed && !this.session.destroyed) {
      return this.session
    }
    const session = (this.options.connect ?? connect)(this.baseUrl)
    const timer = setTimeout(() => this.destroy(session), this.options.connectTimeoutMs ?? 10_000)
    const clear = () => clearTimeout(timer)
    session.once('connect', clear)
    session.once('close', clear)
    // An idle session's error must not escape the request promise or retain its socket.
    session.on('error', () => { clear(); this.destroy(session) })
    this.session = session
    return session
  }

  send(request: Http2Request): Promise<Http2Response> {
    return new Promise<Http2Response>((resolve, reject) => {
      request.signal?.throwIfAborted()
      const session = this.getSession()
      const stream = session.request({
        ...request.headers,
        [HTTP2_HEADER_METHOD]: request.method,
        [HTTP2_HEADER_PATH]: request.path,
      })

      let settled = false
      let status = 0
      let apnsId: string | undefined
      const chunks: Buffer[] = []
      const finish = (error?: unknown, response?: Http2Response) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        request.signal?.removeEventListener('abort', abort)
        if (response) resolve(response)
        else reject(error)
      }
      const abort = () => {
        finish(request.signal?.reason ?? new Error('APNs request aborted'))
        stream.close(constants.NGHTTP2_CANCEL)
        stream.destroy()
      }
      // Absolute deadline includes connecting and response-body consumption, even if data keeps arriving.
      const timer = setTimeout(() => {
        finish(new Error('APNs request timed out'))
        stream.destroy()
        this.destroy(session)
      }, this.options.requestTimeoutMs ?? 15_000)
      request.signal?.addEventListener('abort', abort, { once: true })
      stream.on('response', (headers) => {
        try {
          const rawStatus = headers[HTTP2_HEADER_STATUS]
          status = typeof rawStatus === 'number' ? rawStatus : Number(rawStatus)
          const id = headers['apns-id']
          apnsId = Array.isArray(id) ? id[0] : id
        } catch (error) { finish(error); stream.destroy() }
      })
      // No setEncoding: both the collection and the decoder deal in bytes.
      stream.on('data', (chunk: Buffer) => {
        try { chunks.push(Buffer.from(chunk)) } catch (error) { finish(error); stream.destroy() }
      })
      stream.on('end', () => {
        try { finish(undefined, { status, apnsId, body: Buffer.concat(chunks).toString('utf8') }) }
        catch (error) { finish(error) }
      })
      stream.on('error', (error) => finish(error))
      stream.on('close', () => finish(new Error('APNs stream closed before its response completed')))
      try { stream.end(request.body) } catch (error) { finish(error); stream.destroy() }
    })
  }

  close(): Promise<void> {
    const session = this.session
    this.session = null
    if (!session || session.destroyed) return Promise.resolve()
    return new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); session.off('close', finish); resolve() }
      const timer = setTimeout(() => { session.destroy(); finish() }, this.options.closeTimeoutMs ?? 1_000)
      session.once('close', finish)
      try { session.close(finish) } catch { session.destroy(); finish() }
    })
  }
}

/** Build a real HTTP/2 APNs transport for the given base URL. */
export const createHttp2Transport = (baseUrl: string, options: Http2ApnsTransportOptions = {}): ApnsTransport =>
  new Http2ApnsTransport(baseUrl, options)
