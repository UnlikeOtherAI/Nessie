import type { RelayEnvironmentConnectResponse } from '@nessie/t3-session-source/contracts/relay'
import type { ExecutorT3Routing } from '@nessie/executor-protocol/t3-session'

/** Product routing metadata only. Provider choice never determines application source. */
export type ExecutorSessionDetailSource = 't3' | 'codex' | 'claude' | 'terminal'
export type ExecutorSessionDetailRoute = Readonly<{ executorId: string; sessionId: string }>
export type ExecutorSessionDetailRequest = ExecutorSessionDetailRoute & Readonly<{
  /** Assertion against the server-resolved source, never a selector or a grant. */
  sourceHint?: ExecutorSessionDetailSource
}>

export type ExecutorT3DetailIdentity = ExecutorSessionDetailRoute & Readonly<{
  source: 't3'
  environmentId: ExecutorT3Routing['environmentId']
  threadId: NonNullable<ExecutorT3Routing['sourceThreadId']>
  /** Opaque admitted resource identity, never a host filesystem path. Null stays unknown. */
  physicalRootKey: string | null
  captureGeneration: string | null
}>

export type ExecutorT3ReadyDetailIdentity = ExecutorT3DetailIdentity & Readonly<{
  physicalRootKey: string
  captureGeneration: string
}>

export type ExecutorT3DetailCredentialScope =
  | Readonly<{ kind: 'environment_owner'; environmentId: ExecutorT3Routing['environmentId'] }>
  | Readonly<{
    kind: 'thread_read'
    environmentId: ExecutorT3Routing['environmentId']
    threadId: NonNullable<ExecutorT3Routing['sourceThreadId']>
  }>

export type ExecutorT3DetailUnavailableReason = 'offline' | 'source_conflict' | 'source_unavailable'
  | 'capture_incomplete' | 'retained_read_unbound' | 'client_unbound' | 'gateway_unbound' | 'authority_expired'

export type ExecutorT3DetailUnavailable = Readonly<{
  state: 'unavailable'
  identity: ExecutorT3DetailIdentity
  reason: ExecutorT3DetailUnavailableReason
}>

/** T08 returns this only after canonical selected-team/session admission and source resolution. */
export type ExecutorT3DetailConnectable = Readonly<{
  state: 'connectable'
  identity: ExecutorT3ReadyDetailIdentity
  routeKey: string
  credentialScope: ExecutorT3DetailCredentialScope
  /** ISO timestamp of the producing admission's actual deadline. */
  authorizationExpiresAt: string
}>

export type ExecutorSessionDetailResolution =
  | Readonly<{
    state: 'native'
    identity: ExecutorSessionDetailRoute & Readonly<{ source: Exclude<ExecutorSessionDetailSource, 't3'> }>
  }>
  | ExecutorT3DetailUnavailable
  | ExecutorT3DetailConnectable

/** The original decoded relay response is retained intact; bootstrap material is memory-only. */
export type ExecutorT3DetailConnected = Omit<ExecutorT3DetailConnectable, 'state'> & Readonly<{
  state: 'connected'
  connection: RelayEnvironmentConnectResponse
}>
export type ExecutorT3DetailConnectionResult = ExecutorT3DetailConnected | ExecutorT3DetailUnavailable

/**
 * Production producer contract, not an authorization callback or a test-ready factory.
 * Request data contains only the UUID route and optional source assertion. T08 resolves all
 * original IDs, roots, capture and scope again; a caller cannot supply any of them as authority.
 * Denied/missing/source-mismatch requests use the existing canonical API errors, without identity disclosure.
 */
export interface ExecutorSessionDetailProducer {
  resolveExecutorSessionDetail(
    request: ExecutorSessionDetailRequest, signal: AbortSignal,
  ): Promise<ExecutorSessionDetailResolution>
  connectExecutorT3SessionDetail(
    request: ExecutorSessionDetailRequest, signal: AbortSignal,
  ): Promise<ExecutorT3DetailConnectionResult>
}
