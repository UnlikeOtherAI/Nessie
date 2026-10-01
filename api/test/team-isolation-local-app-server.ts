import { randomUUID } from 'node:crypto'
import { Client } from 'pg'

// Preserve native startup failures while recording only structural signatures
// in this evaluation's private log. No query, tuple or credential is recorded.
const originalQuery = Client.prototype.query
Object.defineProperty(Client.prototype, 'query', { value: function (this: Client, ...args: unknown[]) {
  const result = Reflect.apply(originalQuery, this, args) as unknown
  if (!(result instanceof Promise)) return result
  return result.catch((error: { code?: string; message?: string; where?: string }) => {
    if (error.code === '42883') {
      const missing = error.message?.match(/^function ([a-zA-Z0-9_. (),:[\]<>+\-]+) does not exist$/)
        ?? error.message?.match(/^operator does not exist: ([a-zA-Z0-9_. (),:[\]<>+\-]+)$/)
      if (missing?.[1]) console.error('Native startup missing signature:', missing[1].slice(0, 200))
      for (const frame of error.where?.matchAll(/^PL\/pgSQL function ([a-z0-9_.]+\([^)]*\)) line (\d+) at /gm) ?? []) {
        console.error('Native startup routine:', frame[1]?.slice(0, 160), 'line', frame[2])
      }
    }
    throw error
  })
} })

// The only controlled transport is the identity provider. Product HTTP,
// startup, the embedded worker and all five database roles are production code.
const actualFetch = globalThis.fetch
type ProviderReply = { type: 'uoa.reply'; id: string; status: number; headers: [string, string][]; body: string }
const waiting = new Map<string, { resolve: (response: Response) => void; reject: (error: Error) => void }>()
process.on('message', (message: ProviderReply) => {
  if (message?.type !== 'uoa.reply') return
  const pending = waiting.get(message.id)
  if (!pending) return
  waiting.delete(message.id)
  pending.resolve(new Response(message.status === 204 ? null : message.body,
    { status: message.status, headers: message.headers }))
})
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (new URL(url).hostname !== 'example.com') return actualFetch(input, init)
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  signal?.throwIfAborted()
  const id = randomUUID()
  const result = new Promise<Response>((resolve, reject) => waiting.set(id, { resolve, reject }))
  const headers = Array.from(new Headers(init?.headers).entries())
  const abort = () => waiting.get(id)?.reject(new Error('The owned issuer request was aborted.'))
  const timer = setTimeout(abort, 30_000)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    process.send?.({ type: 'uoa.request', id, url, method: init?.method ?? 'GET', headers, body: init?.body })
    return await result
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    waiting.delete(id)
  }
}

let close: (() => Promise<void>) | undefined
let closing: Promise<void> | undefined
const stop = (): Promise<void> => closing ??= (async () => {
  for (const pending of waiting.values()) pending.reject(new Error('The owned issuer transport closed.'))
  waiting.clear()
  await close?.()
})()
process.once('SIGTERM', () => { void stop().finally(() => process.exit(0)) })
process.once('SIGINT', () => { void stop().finally(() => process.exit(0)) })

try {
  const { startApiServer } = await import('../src/index.js')
  const { app } = await startApiServer()
  close = () => app.close()
  process.send?.({ type: 'api.ready' })
} catch (error) {
  // Detailed native diagnostics stay in the owned private log, never IPC/UI.
  console.error(error)
  process.send?.({ type: 'api.refused' })
  await stop()
  process.exitCode = 1
  process.disconnect?.()
}
