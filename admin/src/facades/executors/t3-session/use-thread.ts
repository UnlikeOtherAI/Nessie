import { useCallback, useEffect, useRef, useState } from 'react'
import * as Option from 'effect/Option'
import type { BrowserThreadHost, ThreadState } from '@nessie/t3-session-source/client'
import type { ExecutorT3DetailUnavailableReason } from '@nessie/schemas/t3-session/detail'
import { getBaseUrl, getExecutorApiOrigin } from '../../../lib/api-client'
import { t3DetailScopeKey } from './connection'
import { connectResolvedT3Detail } from './producer'
import type { useSessionDetail } from './use-detail'
import type { T3ItemInput } from './original-types'

type Host = Awaited<ReturnType<typeof BrowserThreadHost.open>>
type Read = { state?: ThreadState.EnvironmentThreadState; failed?: boolean; historyFailed?: boolean;
  unavailable?: ExecutorT3DetailUnavailableReason }

/** React owns the view lifetime; the original client owns synchronization, history and reconnect. */
export const useT3Thread = (detail: ReturnType<typeof useSessionDetail>) => {
  const { result: resolution, producer, request, context } = detail
  const [read, setRead] = useState<Read>({})
  const host = useRef<{ value: Host; signal: AbortSignal } | undefined>(undefined)
  useEffect(() => {
    if (resolution?.state !== 'connectable') return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, context.signal])
    let handle: Host | undefined
    let expiry: ReturnType<typeof setTimeout> | undefined
    setRead({})
    const open = async () => {
      // Vite may proxy /api while the original source transport uses the declared direct API origin.
      const apiOrigin = import.meta.env.VITE_API_PUBLIC_URL ? getExecutorApiOrigin()
        : new URL(getBaseUrl() || window.location.origin, window.location.origin).origin
      const connected = await connectResolvedT3Detail(producer, request, resolution, apiOrigin, signal)
      if (connected.state === 'unavailable') {
        setRead({ unavailable: connected.reason })
        return
      }
      // A grant is not a live state. Only the original supervisor/state stream may publish one.
      const { BrowserThreadHost } = await import('@nessie/t3-session-source/client')
      signal.throwIfAborted()
      const remaining = Date.parse(connected.authorizationExpiresAt) - Date.now()
      if (remaining <= 0) throw new Error('T3_DETAIL_EXPIRED')
      const originalThreadId = connected.identity.threadId
      expiry = setTimeout(() => {
        if (!signal.aborted) setRead({ unavailable: 'authority_expired' })
        controller.abort()
      }, Math.min(remaining, 2_147_483_647))
      handle = await BrowserThreadHost.open({ connection: connected.connection,
        threadId: originalThreadId,
        scopeKey: t3DetailScopeKey(context.generation, resolution),
        authorizationExpiresAt: connected.authorizationExpiresAt, signal,
        onState: (state) => {
          if (signal.aborted) return
          const projection = Option.getOrNull(state.data)
          if (projection && projection.thread.id !== originalThreadId) {
            setRead({ failed: true })
            controller.abort()
            return
          }
          setRead({ state })
        },
      })
      if (signal.aborted) { await handle.dispose(); return }
      host.current = { value: handle, signal }
      void handle.closed.then(() => {
        if (expiry) clearTimeout(expiry)
        if (!signal.aborted) {
          setRead({ unavailable: 'source_unavailable' })
          controller.abort()
        }
      })
    }
    void open().catch(() => {
      if (!signal.aborted) { setRead({ failed: true }); controller.abort() }
    })
    return () => {
      controller.abort()
      if (expiry) clearTimeout(expiry)
      if (host.current?.value === handle) host.current = undefined
      // Host retains failed cleanup for retry; do not turn a cleanup rejection into a success or log credentials.
      void handle?.dispose().catch(() => undefined)
    }
  }, [context, producer, request, resolution])
  const loadEarlier = useCallback(async (throughEntryId?: string, workAnchorId?: string) => {
    const current = host.current
    if (!current || current.signal.aborted) return
    try {
      const result = await current.value.loadEarlier(throughEntryId, workAnchorId)
      if (!current.signal.aborted && result._tag === 'error') {
        setRead((previous) => ({ ...previous, historyFailed: true }))
      }
    } catch {
      if (!current.signal.aborted) setRead((previous) => ({ ...previous, historyFailed: true }))
    }
  }, [])
  const readItem = useCallback(async (input: T3ItemInput, signal: AbortSignal) => {
    const current = host.current
    if (!current) throw new Error('T3_DETAIL_CLOSED')
    const lifetime = AbortSignal.any([signal, current.signal])
    lifetime.throwIfAborted()
    const item = await current.value.readItem(input, lifetime)
    lifetime.throwIfAborted()
    return item
  }, [])
  return { ...read, loadEarlier, readItem }
}
