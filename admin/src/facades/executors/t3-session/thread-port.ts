import * as Option from 'effect/Option'
import type { BrowserThreadHost, ThreadHistoryController, ThreadState } from '@nessie/t3-session-source/client'
import type {
  ExecutorT3DetailConnectable, ExecutorT3DetailUnavailableReason,
} from '@nessie/schemas/t3-session/detail'
import { isCurrentTeamContent, type TeamContentContext } from '../../../lib/team-content-context'
import type { T3ItemInput, T3ItemResult } from './original-types'

/** An opening attempt's identity. Object identity also distinguishes reopening the same exact route. */
export type T3ThreadBinding = Readonly<{ content: TeamContentContext; requestKey: string }>
export type T3ThreadScope = Readonly<Omit<ExecutorT3DetailConnectable, 'state'> & {
  scopeKey: string
  /** The signal actually supplied to the original host; closure retires this same lifetime. */
  signal: AbortSignal
}>
export type T3ThreadPort = Readonly<T3ThreadScope & {
  state: ThreadState.EnvironmentThreadState
  /** Returns only the latest original state belonging to this same host, or throws on retirement. */
  assertCurrent: () => ThreadState.EnvironmentThreadState
  loadEarlier: (throughEntryId?: string, workAnchorId?: string) =>
    Promise<ThreadHistoryController.ThreadHistoryLoadEarlierResult>
  readItem: (input: T3ItemInput, signal: AbortSignal) => Promise<T3ItemResult>
}>
export type T3ThreadRead = Readonly<{
  binding: T3ThreadBinding
  port?: T3ThreadPort
  failed?: boolean
  historyFailed?: boolean
  unavailable?: ExecutorT3DetailUnavailableReason
}>

/** Synchronous render fence: an effect reset is too late to prevent mixing old state and a new route. */
export const selectT3ThreadRead = (
  binding: T3ThreadBinding | undefined, read: T3ThreadRead | undefined, now = Date.now(),
): T3ThreadRead | undefined => {
  if (!binding || read?.binding !== binding || !isCurrentTeamContent(binding.content)) return undefined
  if (!read.port) return read
  const deadline = Date.parse(read.port.authorizationExpiresAt)
  if (read.port.signal.aborted || !Number.isFinite(deadline) || deadline <= now) return undefined
  return read
}

/** Shared pre/post fence for original handlers and their page-tool consumer. Never a server grant. */
export const assertT3ThreadLifetime = (
  binding: T3ThreadBinding, current: T3ThreadBinding | undefined, signal: AbortSignal,
  authorizationExpiresAt: string, now = Date.now(),
): void => {
  const deadline = Date.parse(authorizationExpiresAt)
  if (binding !== current || signal.aborted || !isCurrentTeamContent(binding.content)
    || !Number.isFinite(deadline) || deadline <= now) throw new Error('T3_DETAIL_RETIRED')
}

/** Only original live state permits page reads; a bootstrap, cache or finite snapshot cannot stand in. */
export const hasLiveT3ThreadState = (state: ThreadState.EnvironmentThreadState): boolean =>
  state.status === 'live' && Option.isSome(state.data) && Option.isNone(state.error)

/** Bind handlers to this original host, never a ref that could dispatch into its replacement. */
export const bindT3ThreadPort = (
  scope: T3ThreadScope, host: Awaited<ReturnType<typeof BrowserThreadHost.open>>,
  assertCurrent: T3ThreadPort['assertCurrent'], failHistory: () => void,
): T3ThreadPort => Object.freeze({ ...scope, state: assertCurrent(), assertCurrent,
  loadEarlier: async (throughEntryId?: string, workAnchorId?: string) => {
    assertCurrent()
    try {
      const result = await host.loadEarlier(throughEntryId, workAnchorId)
      assertCurrent()
      if (result._tag === 'error') failHistory()
      return result
    } catch (error) { assertCurrent(); failHistory(); throw error }
  },
  readItem: async (input: T3ItemInput, caller: AbortSignal) => {
    assertCurrent()
    if (input.threadId !== scope.identity.threadId) throw new Error('T3_DETAIL_ITEM_SCOPE')
    const lifetime = AbortSignal.any([scope.signal, caller])
    lifetime.throwIfAborted()
    try {
      const item = await host.readItem(input, lifetime)
      assertCurrent()
      lifetime.throwIfAborted()
      return item
    } catch (error) { assertCurrent(); lifetime.throwIfAborted(); throw error }
  },
})
