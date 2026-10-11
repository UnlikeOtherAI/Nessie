import { Client, type ClientConfig } from 'pg'

export type PgListenerHandler = (payload: string) => void

/**
 * One `LISTEN` connection per process, shared by every subscriber in it.
 * Channels are re-listened after a reconnect, and nothing here is durable:
 * a notification that arrives while the connection is down is lost, which is
 * why every waiter keeps its own slow fallback read.
 */
export type PgListener = {
  subscribe(channel: string, handler: PgListenerHandler): () => void
  close(): Promise<void>
}

const RECONNECT_DELAY_MS = 1_000
const RECONNECT_MAX_DELAY_MS = 15_000
const CHANNEL_NAME = /^[a-z_][a-z0-9_]*$/

export const createPgListener = (
  connectionConfig: string | ClientConfig,
  options: { onError?: (error: unknown) => void } = {},
): PgListener => {
  const handlers = new Map<string, Set<PgListenerHandler>>()
  let client: Client | null = null
  let closed = false
  let connecting: Promise<void> | null = null
  let reconnectDelay = RECONNECT_DELAY_MS
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  const report = options.onError ?? ((error: unknown) => {
    console.error('[pg-listener]', error instanceof Error ? error.message : String(error))
  })

  const scheduleReconnect = (): void => {
    if (closed || reconnectTimer) return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connect()
    }, reconnectDelay)
    reconnectTimer.unref()
    reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_DELAY_MS)
  }

  const drop = (dead: Client): void => {
    if (client !== dead) return
    client = null
    dead.removeAllListeners()
    void dead.end().catch(() => undefined)
    scheduleReconnect()
  }

  const connect = async (): Promise<void> => {
    if (closed || client) return
    if (connecting) return connecting
    connecting = (async () => {
      const next = new Client(
        typeof connectionConfig === 'string' ? { connectionString: connectionConfig } : connectionConfig,
      )
      next.on('notification', (message) => {
        const set = handlers.get(message.channel)
        if (!set) return
        for (const handler of set) {
          try { handler(message.payload ?? '') } catch (error) { report(error) }
        }
      })
      next.on('error', (error) => { report(error); drop(next) })
      next.on('end', () => drop(next))
      try {
        await next.connect()
        for (const channel of handlers.keys()) await next.query(`LISTEN ${channel}`)
        if (closed) {
          next.removeAllListeners()
          await next.end().catch(() => undefined)
          return
        }
        client = next
        reconnectDelay = RECONNECT_DELAY_MS
      } catch (error) {
        next.removeAllListeners()
        await next.end().catch(() => undefined)
        report(error)
        scheduleReconnect()
      }
    })()
    try { await connecting } finally { connecting = null }
  }

  return {
    subscribe(channel, handler) {
      if (!CHANNEL_NAME.test(channel)) throw new Error(`Invalid Postgres notification channel: ${channel}`)
      if (closed) throw new Error('The Postgres listener is closed.')
      let set = handlers.get(channel)
      const firstForChannel = !set
      if (!set) {
        set = new Set()
        handlers.set(channel, set)
      }
      set.add(handler)
      const live = client
      if (firstForChannel && live) {
        void live.query(`LISTEN ${channel}`).catch((error: unknown) => { report(error); drop(live) })
      }
      if (!live) void connect()
      return () => {
        const current = handlers.get(channel)
        if (!current) return
        current.delete(handler)
        if (current.size > 0) return
        handlers.delete(channel)
        void client?.query(`UNLISTEN ${channel}`).catch(() => undefined)
      }
    },
    async close() {
      closed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectTimer = null
      handlers.clear()
      const current = client
      client = null
      if (current) {
        current.removeAllListeners()
        await current.end().catch(() => undefined)
      }
    },
  }
}

/**
 * Resolve when a notification on `channel` satisfies `matches`, when the
 * timeout elapses, or when the signal aborts. The fallback read that a caller
 * performs on `timeout` is what keeps a lost notification harmless.
 */
export const waitForPgNotification = (
  listener: PgListener,
  channel: string,
  matches: (payload: string) => boolean,
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<'notified' | 'timeout' | 'aborted'> => new Promise((resolve) => {
  if (options.signal?.aborted) { resolve('aborted'); return }
  let settled = false
  const settle = (outcome: 'notified' | 'timeout' | 'aborted'): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    unsubscribe()
    options.signal?.removeEventListener('abort', onAbort)
    resolve(outcome)
  }
  const onAbort = (): void => settle('aborted')
  const timer = setTimeout(() => settle('timeout'), options.timeoutMs)
  const unsubscribe = listener.subscribe(channel, (payload) => {
    let matched = false
    try { matched = matches(payload) } catch { matched = false }
    if (matched) settle('notified')
  })
  options.signal?.addEventListener('abort', onAbort, { once: true })
})
