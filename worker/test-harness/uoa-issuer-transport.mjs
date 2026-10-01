import { randomUUID } from 'node:crypto'

const origin = new URL(process.env.SMOKE_UOA_BASE_URL).origin
const actualFetch = globalThis.fetch
const waiting = new Map()
process.on('message', (message) => {
  if (message?.type !== 'uoa.reply') return
  const pending = waiting.get(message.id)
  if (!pending) return
  waiting.delete(message.id)
  pending.resolve(new Response(message.status === 204 ? null : message.body,
    { status: message.status, headers: message.headers }))
})
process.once('disconnect', () => {
  for (const pending of waiting.values()) pending.reject(new Error('The owned issuer transport closed.'))
  waiting.clear()
})

// Product HTTP and model inference remain real. Only this declared fixture issuer uses IPC.
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (new URL(url).origin !== origin) return actualFetch(input, init)
  if (!process.send || !process.connected) throw new Error('The original fixture issuer is unavailable.')
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  signal?.throwIfAborted()
  const id = randomUUID()
  const result = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }))
  const abort = () => waiting.get(id)?.reject(new Error('The owned issuer request was aborted.'))
  const timer = setTimeout(abort, 30_000)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const request = input instanceof Request ? input : undefined
    const headers = Array.from(new Headers(init?.headers ?? request?.headers).entries())
    const body = init?.body ?? (request && request.method !== 'GET' ? await request.text() : undefined)
    process.send({ type: 'uoa.request', id, url, method: init?.method ?? request?.method ?? 'GET', headers, body })
    return await result
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    waiting.delete(id)
  }
}
