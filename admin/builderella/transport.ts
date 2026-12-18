import type { BuilderellaHost, BuilderellaRequest } from '@nessie/schemas'
import { NetworkError, getToken, setTransport } from '../vendor/builderella/api/client'
import { createSseParser, StreamUnauthorized } from '../vendor/builderella/api/events'
import { setEventConnect } from '../vendor/builderella/api/live'

const encode = (bytes: Uint8Array) => {
  let text = ''
  for (const b of bytes) text += String.fromCharCode(b)
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}
const decode = (text: string) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))

// One browser key per request. A reply from another fleet, connection, or
// request cannot be opened here. Only ciphertext crosses the frame boundary.
async function exchange(host: BuilderellaHost, port: MessagePort, input: unknown, signal?: AbortSignal) {
  const { subtle } = crypto
  const algorithm = { name: 'ECDH', namedCurve: 'P-256' }
  const machine = await subtle.importKey('raw', decode(host.publicKey), algorithm, false, [])
  const pair = await subtle.generateKey(algorithm, true, ['deriveKey'])
  const key = await subtle.deriveKey({ name: 'ECDH', public: machine }, pair.privateKey,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const clientKey = encode(new Uint8Array(await subtle.exportKey('raw', pair.publicKey)))
  const id = crypto.randomUUID()
  const expiresAt = Date.now() + 30_000
  const context = [id, expiresAt, host.fleetId, host.publicKey].join('|')
  const encoder = new TextEncoder()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('request|' + context) },
    key, encoder.encode(JSON.stringify(input)))
  const payload = encode(new Uint8Array([...iv, ...new Uint8Array(data)]))
  const message: BuilderellaRequest = { ...host, id, expiresAt, clientKey, payload }
  const response = await new Promise<string>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    const stop = () => { port1.close(); clearTimeout(timeout); signal?.removeEventListener('abort', fail) }
    const fail = () => { stop(); reject(new NetworkError('Nessie Computer did not answer.')) }
    const timeout = window.setTimeout(fail, 25_000)
    if (signal?.aborted) return fail()
    signal?.addEventListener('abort', fail, { once: true })
    port1.onmessage = event => {
      if (event.data?.id !== id || typeof event.data.payload !== 'string') return fail()
      stop()
      resolve(event.data.payload)
    }
    port.postMessage(message, [port2])
  })
  const bytes = decode(response)
  const clear = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12),
    additionalData: encoder.encode('response|' + context) }, key, bytes.slice(12))
  const json = await new Response(new Blob([clear]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
  return JSON.parse(json) as { status: number; text: string }
}

export function connectDashboard(host: BuilderellaHost, port: MessagePort) {
  setTransport(async (method, path, body, token, signal) => {
    const { status, text } = await exchange(host, port, { method, path, body, token }, signal)
    return { status, body: text ? JSON.parse(text) : undefined }
  })
  setEventConnect(async function* (after, signal) {
    let cursor = after
    const parser = createSseParser(message => {
      try {
        const seq = JSON.parse(message.data).seq
        if (typeof seq === 'number') cursor = Math.max(cursor ?? 0, seq)
      } catch { /* The dashboard reports malformed events. */ }
    })
    while (!signal.aborted) {
      const path = '/events' + (cursor === null ? '' : '?after=' + cursor)
      const { status, text } = await exchange(host, port, { method: 'GET', path, token: getToken() }, signal)
      if (status === 401) throw new StreamUnauthorized()
      if (status !== 200) throw new NetworkError('No event stream')
      parser.feed(text)
      yield text
    }
  })
}
