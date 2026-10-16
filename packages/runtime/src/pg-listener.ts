import { Client, type ClientConfig } from 'pg'

export type PgListenerHandler = (payload: string) => void

export type PgListenerSubscribeOptions = {
  /**
   * Called each time `LISTEN` on this channel takes effect on a connection
   * after this subscription was made: the first connection, when the
   * subscription came before it, and every reconnect. A notification sent
   * before that moment never reached the handler, so the subscriber re-reads
   * whatever it is waiting for. A subscription made while the channel is
   * already listening is covered from the moment `subscribe` returns and is
   * not called until the next reconnect.
   */
  onReconnect?: () => void
}

/**
 * One `LISTEN` connection per process, shared by every subscriber in it.
 * Channels are re-listened after a reconnect, and nothing here is durable:
 * a notification that arrives while the connection is down is lost, which is
 * why every subscriber re-reads on `onReconnect`.
 */
export type PgListener = {
  subscribe(channel: string, handler: PgListenerHandler, options?: PgListenerSubscribeOptions): () => void
  close(): Promise<void>
}

const RECONNECT_DELAY_MS = 1_000
const RECONNECT_MAX_DELAY_MS = 15_000
// Nothing polls behind this connection, so a socket that died without a FIN
// (a dropped NAT entry, a frozen peer) must still be noticed: an idle LISTEN
// connection otherwise looks healthy forever while every wake-up is lost.
// The probe is the connection's own liveness check, like a WebSocket ping.
const LIVENESS_INTERVAL_MS = 30_000
const LIVENESS_TIMEOUT_MS = 10_000
const CHANNEL_NAME = /^[a-z_][a-z0-9_]*$/

type Subscriber = { handler: PgListenerHandler; onReconnect: (() => void) | undefined }

export const createPgListener = (
  connectionConfig: string | ClientConfig,
  options: { onError?: (error: unknown) => void } = {},
): PgListener => {
  // A channel stays listened for the life of the connection once anything has
  // subscribed to it. Unlistening when its last subscriber left opened a gap
  // on the next subscribe — the new `LISTEN` races the subscriber's own read —
  // and cost two round trips per wait for subscribers that come and go.
  const channels = new Map<string, Set<Subscriber>>()
  let listened = new Set<string>()
  let client: Client | null = null
  let pendingClient: Client | null = null
  let closed = false
  let connecting: Promise<void> | null = null
  let reconnectDelay = RECONNECT_DELAY_MS
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let livenessTimer: ReturnType<typeof setInterval> | null = null
  const report = options.onError ?? ((error: unknown) => {
    console.error('[pg-listener]', error instanceof Error ? error.message : String(error))
  })

  const announceListening = (channel: string): void => {
    for (const subscriber of channels.get(channel) ?? []) {
      try { subscriber.onReconnect?.() } catch (error) { report(error) }
    }
  }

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
    listened = new Set()
    if (livenessTimer) clearInterval(livenessTimer)
    livenessTimer = null
    dead.removeAllListeners()
    void dead.end().catch(() => undefined)
    scheduleReconnect()
  }

  const probe = (live: Client): void => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The Postgres listener stopped answering.')), LIVENESS_TIMEOUT_MS)
      timer.unref()
    })
    void Promise.race([live.query('SELECT 1'), timedOut])
      .catch((error: unknown) => { report(error); drop(live) })
      .finally(() => clearTimeout(timer))
  }

  const connect = async (): Promise<void> => {
    if (closed || client) return
    if (connecting) return connecting
    connecting = (async () => {
      const next = new Client(
        typeof connectionConfig === 'string' ? { connectionString: connectionConfig } : connectionConfig,
      )
      pendingClient = next
      next.on('notification', (message) => {
        const subscribers = channels.get(message.channel)
        if (!subscribers) return
        for (const subscriber of subscribers) {
          try { subscriber.handler(message.payload ?? '') } catch (error) { report(error) }
        }
      })
      next.on('error', (error) => { if (!closed) report(error); drop(next) })
      next.on('end', () => drop(next))
      try {
        await next.connect()
        if (closed) return
        // A channel subscribed while these run is still visited: a `Map`
        // iterator reaches keys added before it finishes.
        const established = new Set<string>()
        for (const channel of channels.keys()) {
          await next.query(`LISTEN ${channel}`)
          established.add(channel)
        }
        if (closed) {
          next.removeAllListeners()
          await next.end().catch(() => undefined)
          return
        }
        client = next
        pendingClient = null
        listened = established
        reconnectDelay = RECONNECT_DELAY_MS
        livenessTimer = setInterval(() => probe(next), LIVENESS_INTERVAL_MS)
        livenessTimer.unref()
        for (const channel of established) announceListening(channel)
      } catch (error) {
        next.removeAllListeners()
        // close() destroys a pending socket to interrupt a stalled handshake.
        // That socket needs no second, potentially unbounded, graceful end.
        if (!closed) {
          await next.end().catch(() => undefined)
          report(error)
          scheduleReconnect()
        }
      } finally {
        if (pendingClient === next) pendingClient = null
      }
    })()
    try { await connecting } finally { connecting = null }
  }

  return {
    subscribe(channel, handler, subscribeOptions = {}) {
      if (!CHANNEL_NAME.test(channel)) throw new Error(`Invalid Postgres notification channel: ${channel}`)
      if (closed) throw new Error('The Postgres listener is closed.')
      let subscribers = channels.get(channel)
      if (!subscribers) {
        subscribers = new Set()
        channels.set(channel, subscribers)
      }
      const subscriber: Subscriber = { handler, onReconnect: subscribeOptions.onReconnect }
      subscribers.add(subscriber)
      const live = client
      if (live && !listened.has(channel)) {
        listened.add(channel)
        void live.query(`LISTEN ${channel}`)
          .then(() => { if (client === live) announceListening(channel) })
          .catch((error: unknown) => { report(error); drop(live) })
      }
      if (!live) void connect()
      return () => {
        channels.get(channel)?.delete(subscriber)
      }
    },
    async close() {
      closed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectTimer = null
      if (livenessTimer) clearInterval(livenessTimer)
      livenessTimer = null
      channels.clear()
      const pending = pendingClient
      if (pending) {
        pending.connection.stream.destroy()
      }
      await connecting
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
