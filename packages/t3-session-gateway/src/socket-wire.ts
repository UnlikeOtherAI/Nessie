import type { RawData, WebSocket } from 'ws'
import type * as RpcMessage from 'effect/rpc/RpcMessage'
import { RpcSerialization } from 'effect/rpc'
import { SocketFrameParts } from '@nessie/t3-session-source/engine'
import { T3GatewayTransportError } from './contracts.js'

const MAX_FRAME_BYTES = 8 * 1024 * 1024
const MAX_PENDING_FRAMES = 1000
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024

/** Per-socket bounded storage only. It owns no grants, transcripts or receipts. */
export class T3SocketWire {
  readonly controller = new AbortController()
  private readonly parser = RpcSerialization.json.makeUnsafe()
  private readonly pending: string[] = []
  private pendingBytes = 0
  private queuedOutputBytes = 0
  private wake: (() => void) | undefined
  private output: Promise<void> = Promise.resolve()
  private readonly requests = new Map<string, boolean>()
  private readonly chunkSizes = new Map<string, number[]>()
  private unacknowledgedBytes = 0
  private closing = false

  constructor(private readonly socket: WebSocket, private readonly multipart: boolean) {
    // Install before any admission await; ws does not buffer events for a future listener.
    socket.on('message', this.onMessage)
    socket.once('close', this.onClose)
    socket.on('error', this.onClose)
  }

  private readonly onClose = () => {
    this.controller.abort()
    this.pending.length = 0
    this.pendingBytes = 0
    this.wake?.()
    this.requests.clear()
    this.chunkSizes.clear()
    this.unacknowledgedBytes = 0
  }

  private readonly onMessage = (data: RawData, binary: boolean) => {
    const size = Array.isArray(data) ? data.reduce((total, part) => total + part.byteLength, 0) : data.byteLength
    if (binary || size > MAX_FRAME_BYTES || this.pendingBytes + size > MAX_FRAME_BYTES
      || this.pending.length >= MAX_PENDING_FRAMES) {
      this.close(1009)
      return
    }
    const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data)
    this.pending.push(bytes.toString('utf8'))
    this.pendingBytes += size
    this.wake?.()
  }

  async *messages(): AsyncGenerator<RpcMessage.FromClientEncoded> {
    while (!this.controller.signal.aborted) {
      if (this.pending.length === 0) {
        await new Promise<void>(resolve => { this.wake = resolve })
        this.wake = undefined
        continue
      }
      const frame = this.pending.shift()!
      this.pendingBytes -= Buffer.byteLength(frame)
      let values: readonly unknown[]
      try { values = this.parser.decode(frame) } catch { throw new T3GatewayTransportError('invalid_request') }
      if (values.length > MAX_PENDING_FRAMES) throw new T3GatewayTransportError('capacity')
      for (const value of values) {
        if (!isClientMessage(value)) throw new T3GatewayTransportError('invalid_request')
        if (value._tag === 'Request') {
          const key = String(value.id)
          if (this.requests.has(key) || this.requests.size >= 64) throw new T3GatewayTransportError('capacity')
          this.requests.set(key, value.discard === true)
        } else if (value._tag === 'Ack') {
          const sizes = this.chunkSizes.get(String(value.requestId))
          this.unacknowledgedBytes -= sizes?.shift() ?? 0
        }
        yield value
      }
    }
  }

  send(response: RpcMessage.FromServerEncoded): Promise<void> {
    if (response._tag === 'Exit') {
      const key = String(response.requestId)
      if (!this.requests.get(key)) this.requests.delete(key)
      this.unacknowledgedBytes -= this.chunkSizes.get(key)?.reduce((sum, size) => sum + size, 0) ?? 0
      this.chunkSizes.delete(key)
    }
    const encoded = this.parser.encode(response)
    if (typeof encoded !== 'string') return Promise.reject(new T3GatewayTransportError('invalid_request'))
    const size = Buffer.byteLength(encoded)
    if (response._tag === 'Chunk') {
      if (this.unacknowledgedBytes > 0 && this.unacknowledgedBytes + size > MAX_FRAME_BYTES) {
        this.close(1013)
        return Promise.reject(new T3GatewayTransportError('capacity'))
      }
      const key = String(response.requestId)
      const sizes = this.chunkSizes.get(key) ?? []
      sizes.push(size)
      this.chunkSizes.set(key, sizes)
      this.unacknowledgedBytes += size
    }
    // A bounded initial snapshot may be larger than the ordinary pending budget.
    if (size > MAX_RESPONSE_BYTES || this.queuedOutputBytes > 0
      && this.queuedOutputBytes + size > MAX_FRAME_BYTES) {
      this.close(1013)
      return Promise.reject(new T3GatewayTransportError('capacity'))
    }
    this.queuedOutputBytes += size
    const task = this.output.then(async () => {
      const frames = this.multipart ? SocketFrameParts.splitSocketFrame(encoded) : [encoded]
      for (const frame of frames) {
        if (this.controller.signal.aborted) throw new T3GatewayTransportError('closed')
        await new Promise<void>((resolve, reject) => {
          this.socket.send(frame, error => error ? reject(new T3GatewayTransportError('closed')) : resolve())
        })
      }
    }).finally(() => { this.queuedOutputBytes -= size })
    // Serialize the entire message so a Pong or a second stream cannot split a
    // multipart snapshot. Keep a rejection handler on the stored tail.
    this.output = task.catch(() => { this.close(1013) })
    return task
  }

  close(code = 1000): void {
    if (this.closing) return
    this.closing = true
    this.onClose()
    this.socket.off('message', this.onMessage)
    // Keep the error sink until the close handshake finishes; a failed final
    // write must not become an unhandled EventEmitter error in the API process.
    this.socket.once('close', () => {
      this.socket.off('close', this.onClose)
      this.socket.off('error', this.onClose)
    })
    this.socket.close(code)
  }

  finishRequest(id: string | number): void { this.requests.delete(String(id)) }
}

const isId = (value: unknown): value is string | number =>
  typeof value === 'string' && value.length > 0 && value.length <= 512
  || typeof value === 'number' && Number.isSafeInteger(value)

/** Validate only Effect's envelope; method payloads are decoded by the original RpcServer. */
const isClientMessage = (value: unknown): value is RpcMessage.FromClientEncoded => {
  if (!value || typeof value !== 'object' || !('_tag' in value)) return false
  if (value._tag === 'Ping' || value._tag === 'Eof') return true
  if (value._tag === 'Ack' || value._tag === 'Interrupt') return 'requestId' in value && isId(value.requestId)
  if (value._tag !== 'Request' || !('id' in value) || !isId(value.id)
    || !('tag' in value) || typeof value.tag !== 'string' || !('payload' in value)
    || !('headers' in value) || !Array.isArray(value.headers) || value.headers.length > 32) return false
  if ('discard' in value && value.discard !== undefined && value.discard !== true
    || 'isNotification' in value && value.isNotification !== undefined && value.isNotification !== true) return false
  return value.headers.every((pair: unknown) => Array.isArray(pair) && pair.length === 2
    && pair.every((part: unknown) => typeof part === 'string' && part.length <= 4096))
}
