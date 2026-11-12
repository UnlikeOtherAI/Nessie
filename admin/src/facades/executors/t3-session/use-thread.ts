import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as Option from 'effect/Option'
import type { BrowserThreadHost, ThreadState } from '@nessie/t3-session-source/client'
import { getBaseUrl, getExecutorApiOrigin } from '../../../lib/api-client'
import { t3DetailScopeKey } from './connection'
import { connectResolvedT3Detail } from './producer'
import type { useSessionDetail } from './use-detail'
import { assertT3ThreadLifetime, bindT3ThreadPort, selectT3ThreadRead,
  type T3ThreadBinding, type T3ThreadRead } from './thread-port'

type Host = Awaited<ReturnType<typeof BrowserThreadHost.open>>

/** React binds a view lifetime; the original host alone produces state, history and synchronization. */
export const useT3Thread = (detail: ReturnType<typeof useSessionDetail>) => {
  const { result: resolution, producer, request, context, key } = detail
  const binding = useMemo(() => resolution?.state === 'connectable'
    ? { content: context, requestKey: key, producer, request, resolution } : undefined,
  [context, key, producer, request, resolution])
  const [read, setRead] = useState<T3ThreadRead>()
  const active = useRef<T3ThreadBinding | undefined>(undefined)
  // Layout cleanup retires the previous host before the owning page registers its replacement's tools.
  useLayoutEffect(() => {
    if (!binding || resolution?.state !== 'connectable') return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, context.signal])
    active.current = binding
    let handle: Host | undefined
    let latestState: ThreadState.EnvironmentThreadState | undefined
    let expiry: ReturnType<typeof setTimeout> | undefined
    setRead({ binding })
    const failHistory = () => setRead(previous => previous?.binding === binding && !signal.aborted
      ? { ...previous, historyFailed: true } : previous)
    const open = async () => {
      const apiOrigin = import.meta.env.VITE_API_PUBLIC_URL ? getExecutorApiOrigin()
        : new URL(getBaseUrl() || window.location.origin, window.location.origin).origin
      const connected = await connectResolvedT3Detail(producer, request, resolution, apiOrigin, signal)
      signal.throwIfAborted()
      if (connected.state === 'unavailable') {
        setRead({ binding, unavailable: connected.reason })
        return
      }
      const { BrowserThreadHost } = await import('@nessie/t3-session-source/client')
      signal.throwIfAborted()
      // No port, handler or callback retains the connected envelope or its bootstrap material.
      const metadata = { identity: Object.freeze({ ...connected.identity }),
        credentialScope: Object.freeze({ ...connected.credentialScope }), routeKey: connected.routeKey,
        authorizationExpiresAt: connected.authorizationExpiresAt }
      const scope = Object.freeze({ ...metadata,
        scopeKey: t3DetailScopeKey(context.generation, { ...metadata, state: 'connectable' })
          + ':' + crypto.randomUUID(),
      })
      const assertCurrent = () => {
        assertT3ThreadLifetime(binding, active.current, signal, scope.authorizationExpiresAt)
        if (!handle || !latestState) throw new Error('T3_DETAIL_STATE_UNAVAILABLE')
        const projection = Option.getOrNull(latestState.data)
        if (projection && projection.thread.id !== scope.identity.threadId) {
          throw new Error('T3_DETAIL_IDENTITY_CHANGED')
        }
        return latestState
      }
      const publish = () => {
        // Original callbacks can precede open's return. Publish only when its real handle also exists.
        if (!handle || !latestState || signal.aborted || active.current !== binding) return
        const port = bindT3ThreadPort({ ...scope, signal }, handle, assertCurrent, failHistory)
        setRead({ binding, port })
      }
      const armExpiry = () => {
        if (signal.aborted) return
        const remaining = Date.parse(scope.authorizationExpiresAt) - Date.now()
        if (!Number.isFinite(remaining) || remaining <= 0) {
          latestState = undefined
          setRead({ binding, unavailable: 'authority_expired' })
          controller.abort()
        } else expiry = setTimeout(armExpiry, Math.min(remaining, 2_147_483_647))
      }
      armExpiry()
      signal.throwIfAborted()
      handle = await BrowserThreadHost.open({ connection: connected.connection,
        threadId: scope.identity.threadId, scopeKey: scope.scopeKey,
        authorizationExpiresAt: scope.authorizationExpiresAt, signal,
        onState: state => {
          if (signal.aborted || active.current !== binding) return
          const projection = Option.getOrNull(state.data)
          if (projection && projection.thread.id !== scope.identity.threadId) {
            setRead({ binding, failed: true })
            controller.abort()
            return
          }
          latestState = state
          publish()
        },
      })
      if (signal.aborted) { await handle.dispose(); return }
      void handle.closed.then(() => {
        if (expiry) clearTimeout(expiry)
        latestState = undefined
        if (!signal.aborted) {
          setRead({ binding, unavailable: 'source_unavailable' })
          controller.abort()
        }
      })
      publish()
    }
    void open().catch(() => {
      if (!signal.aborted) { setRead({ binding, failed: true }); controller.abort() }
    })
    return () => {
      controller.abort()
      latestState = undefined
      if (active.current === binding) active.current = undefined
      if (expiry) clearTimeout(expiry)
      // The original host retains and retries failed persistent cleanup.
      void handle?.dispose().catch(() => undefined)
    }
  }, [binding, context, producer, request, resolution])
  const selected = selectT3ThreadRead(binding, read)
  return selected && { port: selected.port, failed: selected.failed,
    historyFailed: selected.historyFailed, unavailable: selected.unavailable }
}
