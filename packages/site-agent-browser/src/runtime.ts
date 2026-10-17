import {
  MAX_SITE_AGENT_FRAME_BYTES,
  SITE_AGENT_PROTOCOL,
  isRecord,
  readCommand,
  readEnvelope,
  type SiteAgentEnvelope,
  type SiteAgentResult,
} from './contract.js'
import { executeSiteCommand } from './driver.js'
import { SiteObserver } from './observer.js'

export type SiteAgentSession = { ticket: string; websocketUrl: string }
export type SiteAgentOptions = {
  document?: Document
  session: () => Promise<SiteAgentSession>
  redact?: (text: string) => string
  onState?: (state: 'connecting' | 'connected' | 'disconnected' | 'refused') => void
}

export type SiteAgentHandle = {
  dispose: () => void
  reconnect: () => void
  notifyRoute: () => void
}

const MAX_COMPLETED = 256
const MAX_RECONNECT_MS = 30_000

/**
 * One restricted executor in one customer document. It has no model client,
 * credentials, arbitrary eval, selector grammar, or cross-origin frame access.
 */
export const startSiteAgent = (options: SiteAgentOptions): SiteAgentHandle => {
  const document = options.document ?? globalThis.document
  const observer = new SiteObserver(document, options.redact)
  let socket: WebSocket | null = null
  let connecting = false
  let disposed = false
  let connectionId = ''
  let leaseEpoch = 0
  let documentId = crypto.randomUUID()
  let sequence = 0
  let serverSequence = -1
  let reconnectDelay = 1_000
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let grantTimer: ReturnType<typeof setTimeout> | null = null
  let authTimer: ReturnType<typeof setTimeout> | null = null
  let work = Promise.resolve()
  const completed = new Map<string, SiteAgentResult>()
  const active = new Map<string, AbortController>()

  const send = (type: string, payload: unknown, operationId?: string, attemptId?: string): void => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    const frame: SiteAgentEnvelope = {
      protocol: SITE_AGENT_PROTOCOL,
      messageId: crypto.randomUUID(),
      type, connectionId, leaseEpoch, documentId, sequence: ++sequence,
      ...(operationId ? { operationId } : {}),
      ...(attemptId ? { attemptId } : {}),
      payload,
    }
    const raw = JSON.stringify(frame)
    if (new TextEncoder().encode(raw).length <= MAX_SITE_AGENT_FRAME_BYTES) {
      socket.send(raw)
    } else if (type === 'operation.result') {
      // Never silently lose a reliable result; an action may already have
      // happened even when its evidence cannot fit in this control frame.
      socket.send(JSON.stringify({ ...frame,
        payload: { status: 'outcome_unknown', error: 'result_too_large' } }))
    }
  }

  const close = (): void => {
    if (grantTimer) clearTimeout(grantTimer)
    grantTimer = null
    if (authTimer) clearTimeout(authTimer)
    authTimer = null
    for (const controller of active.values()) controller.abort()
    active.clear()
    socket?.close()
    socket = null
    observer.invalidate()
    connectionId = ''
    leaseEpoch = 0
    serverSequence = -1
  }

  const scheduleReconnect = (): void => {
    if (disposed || reconnectTimer || document.visibilityState === 'hidden') return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connect()
    }, reconnectDelay)
    reconnectDelay = Math.min(MAX_RECONNECT_MS, reconnectDelay * 2)
  }

  const run = (frame: SiteAgentEnvelope): void => {
    const operationId = frame.operationId
    const attemptId = frame.attemptId
    if (!operationId || !attemptId || !isRecord(frame.payload)) return
    const previous = completed.get(operationId)
    if (previous) {
      send('operation.result', previous, operationId, attemptId)
      return
    }
    if (active.has(operationId)) {
      send('operation.received', {}, operationId, attemptId)
      return
    }
    const command = readCommand(frame.payload)
    if (!command) {
      send('operation.result', { status: 'unsupported', error: 'invalid_command' }, operationId, attemptId)
      return
    }
    send('operation.received', {}, operationId, attemptId)
    const controller = new AbortController()
    active.set(operationId, controller)
    const dispatchedOn = { connectionId, leaseEpoch }
    // Mutations remain serialized in the document. Cancellation has its own
    // handler and never waits behind this queue.
    work = work.then(async () => {
      if (controller.signal.aborted) return { status: 'failed', error: 'cancelled' } as SiteAgentResult
      return executeSiteCommand(observer, document, command, controller.signal)
    }).then((result) => {
      completed.set(operationId, result)
      if (completed.size > MAX_COMPLETED) completed.delete(completed.keys().next().value!)
      if (connectionId === dispatchedOn.connectionId && leaseEpoch === dispatchedOn.leaseEpoch) {
        send('operation.result', result, operationId, attemptId)
      }
    }).catch(() => {
      const result: SiteAgentResult = { status: 'outcome_unknown', error: 'runtime_error' }
      completed.set(operationId, result)
      if (connectionId === dispatchedOn.connectionId && leaseEpoch === dispatchedOn.leaseEpoch) {
        send('operation.result', result, operationId, attemptId)
      }
    }).finally(() => { active.delete(operationId) })
  }

  const receive = (raw: string): void => {
    const frame = readEnvelope(raw)
    if (!frame || frame.documentId !== documentId || frame.sequence <= serverSequence) return
    serverSequence = frame.sequence
    if (!connectionId && frame.type === 'auth.ok' && isRecord(frame.payload)
      && typeof frame.payload.connectionId === 'string'
      && Number.isSafeInteger(frame.payload.leaseEpoch)
      && typeof frame.payload.expiresAt === 'string') {
      connectionId = frame.payload.connectionId
      leaseEpoch = Number(frame.payload.leaseEpoch)
      if (authTimer) clearTimeout(authTimer)
      authTimer = null
      reconnectDelay = 1_000
      const remaining = Date.parse(frame.payload.expiresAt) - Date.now()
      if (!Number.isFinite(remaining) || remaining <= 0 || remaining > 10 * 60_000) {
        close()
        return
      }
      grantTimer = setTimeout(() => { close(); scheduleReconnect() }, remaining)
      options.onState?.('connected')
      return
    }
    if (!connectionId && frame.type === 'auth.refused') {
      close()
      options.onState?.('refused')
      return
    }
    if (!connectionId || frame.connectionId !== connectionId || frame.leaseEpoch !== leaseEpoch) return
    if (frame.type === 'operation.cancel' && frame.operationId) {
      active.get(frame.operationId)?.abort()
      send('operation.cancelled', {}, frame.operationId, frame.attemptId)
    } else if (frame.type === 'operation.execute') run(frame)
  }

  const connect = async (): Promise<void> => {
    if (disposed || socket || connecting) return
    connecting = true
    options.onState?.('connecting')
    try {
      const session = await options.session()
      if (disposed) return
      if (!session.ticket || session.ticket.length > 256) {
        options.onState?.('refused')
        return
      }
      const url = new URL(session.websocketUrl)
      if (url.username || url.password || (url.protocol !== 'wss:'
        && !(url.protocol === 'ws:' && url.hostname === 'localhost'))) {
        options.onState?.('refused')
        return
      }
      if (url.search || url.hash) {
        options.onState?.('refused')
        return
      }
      const opened = new WebSocket(url, SITE_AGENT_PROTOCOL)
      socket = opened
      opened.addEventListener('open', () => {
        send('auth', { ticket: session.ticket, documentId })
        authTimer = setTimeout(() => {
          if (socket === opened && !connectionId) {
            close()
            options.onState?.('disconnected')
            scheduleReconnect()
          }
        }, 5_000)
      })
      opened.addEventListener('message', (event) => {
        if (typeof event.data === 'string') receive(event.data)
      })
      opened.addEventListener('close', () => {
        if (socket !== opened) return
        close()
        options.onState?.('disconnected')
        scheduleReconnect()
      })
    } catch {
      options.onState?.('disconnected')
      scheduleReconnect()
    } finally {
      connecting = false
    }
  }

  const onPageHide = (): void => close()
  const onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) documentId = crypto.randomUUID()
    void connect()
  }
  const onVisibility = (): void => { if (document.visibilityState === 'visible') void connect() }
  document.defaultView?.addEventListener('pagehide', onPageHide)
  document.defaultView?.addEventListener('pageshow', onPageShow)
  document.addEventListener('visibilitychange', onVisibility)
  void connect()
  return {
    dispose: () => {
      disposed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      close()
      document.defaultView?.removeEventListener('pagehide', onPageHide)
      document.defaultView?.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onVisibility)
    },
    reconnect: () => { close(); void connect() },
    notifyRoute: () => { observer.invalidate() },
  }
}
