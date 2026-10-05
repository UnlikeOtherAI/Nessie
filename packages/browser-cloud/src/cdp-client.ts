import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from './errors.js'
import { openPinnedWebSocket, type PinnedWebSocket } from './pinned-websocket.js'

/**
 * A minimal Chrome DevTools Protocol client over the pinned WebSocket.
 *
 * Browserbase hands back a *browser-level* connect URL, so unlike the
 * executor's guest agent (which dials a page's debugger URL directly) this
 * attaches to a page target and sends every page command with that flat
 * session id.
 */

export type CdpProtocolEvent = { method: string; params: Record<string, unknown>; sessionId: string | null }
export type CdpClient = {
  onProtocolEvent?: (listener: (event: CdpProtocolEvent) => void) => () => void
  call: (
    method: string,
    params?: Record<string, unknown>,
    options?: { sessionId?: string | null },
  ) => Promise<Record<string, unknown>>
  /** The attached page session; null until `attachToPage` runs. */
  pageSessionId: () => string | null
  /** The target the attached page session is on; null until `attachToPage` runs. */
  pageTargetId?: () => string | null
  attachToPage: (targetId?: string) => Promise<string>
  /** Focus and attach to an existing page target without exposing CDP ids to a provider URL. */
  activatePage: (targetId: string) => Promise<void>
  targets: () => Promise<Array<{
    targetId: string
    type: string
    title: string
    url: string
    openerId?: string
  }>>
  close: () => void
  closed: Promise<void>
}

export type CdpTargetEvent =
  | { type: 'created' | 'changed'; target: NonNullable<Awaited<ReturnType<CdpClient['targets']>>[number]> }
  | { type: 'destroyed'; targetId: string }
  | {
    type: 'attached'
    target: NonNullable<Awaited<ReturnType<CdpClient['targets']>>[number]>
    sessionId: string
  }
  | { type: 'detached'; sessionId: string; targetId?: string }

/** Additive target-scoped APIs; existing callers keep their active-page API. */
export type TargetAwareCdpClient = CdpClient & {
  attachToTarget: (targetId: string) => Promise<string>
  onTargetEvent: (listener: (event: CdpTargetEvent) => void) => () => void
}

type Pending = {
  resolve: (value: Record<string, unknown>) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

const DEFAULT_CALL_TIMEOUT_MS = 30_000

export const connectCdp = async (
  connectUrl: string,
  options: {
    callTimeoutMs?: number
    openImpl?: typeof openPinnedWebSocket
  } = {},
): Promise<TargetAwareCdpClient> => {
  const callTimeoutMs = options.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS
  const pending = new Map<number, Pending>()
  const protocolListeners = new Set<(event: CdpProtocolEvent) => void>()
  const targetEventListeners = new Set<(event: CdpTargetEvent) => void>()
  let nextId = 1
  let attachedSessionId: string | null = null
  let attachedTargetId: string | null = null
  let socketError: Error | null = null

  const failAll = (): void => {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer)
      // These frames have already been sent. A lost connection is not proof
      // that the action did nothing; NO_SESSION is reserved for pre-dispatch
      // refusal so worker callers cannot retry a possibly completed effect.
      entry.reject(new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
        'The browser connection was interrupted after dispatch; the command outcome is unknown.',
      ))
    }
    pending.clear()
  }

  const open = options.openImpl ?? openPinnedWebSocket
  let socket: PinnedWebSocket
  socket = await open(connectUrl, {
    onMessage: (payload) => {
      let message: Record<string, unknown>
      try {
        message = JSON.parse(payload) as Record<string, unknown>
      } catch {
        return
      }
      const id = message.id
      if (typeof id !== 'number') {
        const method = message.method
        const params = message.params
        if (typeof method !== 'string' || !params || typeof params !== 'object') return
        const eventParams = params as Record<string, unknown>
        for (const listener of protocolListeners) {
          try {
            listener({ method, params: eventParams,
              sessionId: typeof message.sessionId === 'string' ? message.sessionId : null })
          }
          catch { socket.close() }
        }
        const rawTarget = eventParams.targetInfo
        const target = rawTarget && typeof rawTarget === 'object'
          ? readTargetInfo(rawTarget as Record<string, unknown>)
          : null
        let event: CdpTargetEvent | null = null
        if (method === 'Target.targetCreated' && target) event = { type: 'created', target }
        if (method === 'Target.targetInfoChanged' && target) event = { type: 'changed', target }
        if (method === 'Target.targetDestroyed' && typeof eventParams.targetId === 'string') {
          event = { type: 'destroyed', targetId: eventParams.targetId }
        }
        if (
          method === 'Target.attachedToTarget'
          && target && typeof eventParams.sessionId === 'string'
        ) {
          event = { type: 'attached', target, sessionId: eventParams.sessionId }
        }
        if (method === 'Target.detachedFromTarget' && typeof eventParams.sessionId === 'string') {
          event = {
            type: 'detached',
            sessionId: eventParams.sessionId,
            ...(typeof eventParams.targetId === 'string' ? { targetId: eventParams.targetId } : {}),
          }
        }
        if (event) {
          for (const listener of targetEventListeners) {
            try {
              listener(event)
            } catch {
              // A listener's failure is its own: it must not escape into the
              // socket's data handler or stop the other listeners.
            }
          }
        }
        return
      }
      const entry = pending.get(id)
      if (!entry) return
      pending.delete(id)
      clearTimeout(entry.timer)
      const error = message.error as { message?: unknown } | undefined
      if (error) {
        entry.reject(new CloudBrowserError(
          CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
          typeof error.message === 'string' ? error.message : 'The browser rejected the command.',
        ))
        return
      }
      entry.resolve((message.result as Record<string, unknown>) ?? {})
    },
    onClose: (error) => {
      socketError = error
        ?? new CloudBrowserError(
          CLOUD_BROWSER_ERROR_CODES.NO_SESSION,
          'The browser connection closed.',
        )
      failAll()
    },
  })

  const call: CdpClient['call'] = (method, params = {}, callOptions = {}) => {
    if (socketError) return Promise.reject(socketError)
    const id = nextId
    nextId += 1
    const sessionId = callOptions.sessionId === undefined
      ? attachedSessionId
      : callOptions.sessionId
    const frame = JSON.stringify({
      id,
      method,
      params,
      ...(sessionId ? { sessionId } : {}),
    })
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        // A timed-out CDP command is genuinely ambiguous — the page may have
        // acted. The caller converts this into the unknown-outcome error.
        reject(new CloudBrowserError(
          CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
          `The browser did not answer ${method} in time.`,
        ))
      }, callTimeoutMs)
      pending.set(id, { resolve, reject, timer })
      try {
        socket.send(frame)
      } catch (error) {
        pending.delete(id)
        clearTimeout(timer)
        reject(error as Error)
      }
    })
  }

  const targets: CdpClient['targets'] = async () => {
    const result = await call('Target.getTargets', {}, { sessionId: null })
    const infos = result.targetInfos
    if (!Array.isArray(infos)) return []
    return infos.flatMap((entry) => {
      const row = entry as Record<string, unknown>
      const target = readTargetInfo(row)
      return target ? [target] : []
    })
  }

  const attachToTarget: TargetAwareCdpClient['attachToTarget'] = async (targetId) => {
    const target = (await targets()).find((candidate) =>
      candidate.targetId === targetId && candidate.type === 'page',
    )
    if (!target) {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
        'That browser tab is no longer open.',
      )
    }
    const attached = await call(
      'Target.attachToTarget',
      { targetId, flatten: true },
      { sessionId: null },
    )
    const sessionId = attached.sessionId
    if (typeof sessionId !== 'string') {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
        'The cloud browser did not return a page session.',
      )
    }
    await call('Page.enable', {}, { sessionId })
    await call('DOM.enable', {}, { sessionId })
    await call('Accessibility.enable', {}, { sessionId })
    return sessionId
  }

  const attachToPage: CdpClient['attachToPage'] = async (targetId) => {
    const pages = (await targets()).filter((target) => target.type === 'page')
    const page = targetId
      ? pages.find((target) => target.targetId === targetId)
      : pages[0]
    if (!page) {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
        'The cloud browser has no page open.',
      )
    }
    const sessionId = await attachToTarget(page.targetId)
    // One page session per connection: moving to another tab lets the old
    // one go, so a run that switches tabs does not pile sessions up on the
    // pooled socket. Best effort — the old target may already be gone.
    const previous = attachedSessionId
    attachedSessionId = sessionId
    attachedTargetId = page.targetId
    if (previous && previous !== sessionId) {
      await call('Target.detachFromTarget', { sessionId: previous }, { sessionId: null }).catch(() => undefined)
    }
    return sessionId
  }
  const activatePage: CdpClient['activatePage'] = async (targetId) => {
    const target = (await targets()).find((candidate) =>
      candidate.targetId === targetId && candidate.type === 'page',
    )
    if (!target) {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
        'That browser tab is no longer open.',
      )
    }
    await call('Target.activateTarget', { targetId }, { sessionId: null })
    await attachToPage(targetId)
  }

  return {
    call,
    pageSessionId: () => attachedSessionId,
    pageTargetId: () => attachedTargetId,
    attachToPage,
    attachToTarget,
    onProtocolEvent: (listener) => {
      protocolListeners.add(listener)
      return () => protocolListeners.delete(listener)
    },
    onTargetEvent: (listener) => {
      targetEventListeners.add(listener)
      return () => targetEventListeners.delete(listener)
    },
    activatePage,
    targets,
    close: () => {
      socketError ??= new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.NO_SESSION,
        'The browser connection closed.',
      )
      failAll()
      targetEventListeners.clear()
      protocolListeners.clear()
      socket.close()
    },
    closed: socket.closed,
  }
}

const readTargetInfo = (
  row: Record<string, unknown>,
): NonNullable<Awaited<ReturnType<CdpClient['targets']>>[number]> | null => {
  if (typeof row.targetId !== 'string' || typeof row.type !== 'string') return null
  return {
    targetId: row.targetId,
    type: row.type,
    title: typeof row.title === 'string' ? row.title : '',
    url: typeof row.url === 'string' ? row.url : '',
    ...(typeof row.openerId === 'string' ? { openerId: row.openerId } : {}),
  }
}
