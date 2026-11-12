import type { FastifyRequest } from 'fastify'
import type {
  ExecutorT3Error, ExecutorT3HttpFailure, ExecutorT3HttpReply, ExecutorT3HttpRequest,
  ExecutorT3Request, ExecutorT3Result, ExecutorT3Routing,
} from '@nessie/executor-protocol/t3-session'

export type T3FiniteRequest = Extract<ExecutorT3Request, {
  method: Extract<ExecutorT3Result, { kind: 'result' }>['method']
}>
export type T3StreamRequest = Extract<ExecutorT3Request, {
  method: Extract<ExecutorT3Result, { kind: 'stream' }>['method']
}>
export type T3FiniteReply = Extract<ExecutorT3Result, { kind: 'result' }> | ExecutorT3Error
export type T3StreamReply = Extract<ExecutorT3Result, { kind: 'stream' }> | ExecutorT3Error
export type T3HttpReply = ExecutorT3HttpReply | ExecutorT3HttpFailure

/**
 * Required production broker binding, supplied by the admission/broker owners.
 * This interface is not a credential, authority producer or implementation.
 * Its lifetime is one HTTP request or one ticket-admitted socket. Never persist it.
 */
export interface T3GatewayBinding {
  /** Revocation, expiry, source replacement and executor lane loss abort this signal. */
  readonly invalidated: AbortSignal
  /** Fresh server-owned routing and current selected-team/session authority. */
  current(signal: AbortSignal): Promise<Omit<ExecutorT3Routing, 'correlationId' | 'relayOrdinal'>>
  /** Authorize every decoded target, filter every referenced result, fence before release. */
  http(request: ExecutorT3HttpRequest, signal: AbortSignal): Promise<T3HttpReply>
  /**
   * Claim/reconcile the existing receipt; interruption cancels demand, not work.
   * Input-aware admission is mandatory: vcs.listRefs with refresh === true needs
   * mutation admission and a durable-command-or-delivery receipt even though the
   * generic source ledger says none. A commandId supplies no authority by itself.
   * Command initiation is protected broker context captured from the actual
   * authenticated entrypoint. Never accept it from this original request, an
   * operation-ID header or a tool argument; reads may omit initiation.
   */
  finite(request: T3FiniteRequest, signal: AbortSignal): Promise<T3FiniteReply>
  /** Pull-based bounded demand. return()/abort releases subscription and host credits. */
  stream(request: T3StreamRequest, signal: AbortSignal): AsyncIterable<T3StreamReply>
  /** Release this reader/connection only. Never signal or stop a provider. */
  close(): Promise<void>
}

/** No default implementation: registration requires the actual canonical ingress. */
export interface T3GatewayIngress {
  /** Resolve the mounted key, validate credential/proof and selected team. */
  http(request: FastifyRequest, signal: AbortSignal): Promise<T3GatewayBinding>
  /** Consume the one-use RPC ticket for the exact public URL before upgrade. */
  rpc(request: FastifyRequest, signal: AbortSignal): Promise<T3GatewayBinding>
}

export const T3_ENVIRONMENT_MOUNT = '/t3/environments/:routeKey'
export const T3_OPERATION_ID_HEADER = 'x-nessie-t3-operation-id'

/** Only these stable codes may cross a transport defect boundary. Never forward cause text. */
export class T3GatewayTransportError extends Error {
  constructor(readonly code: 'unavailable' | 'invalid_request' | 'capacity' | 'correlation' | 'closed') {
    super(`T3_GATEWAY_${code.toUpperCase()}`)
  }
}
