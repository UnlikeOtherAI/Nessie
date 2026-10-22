import type { RealtimeNotificationPayload, RealtimeReplayEvent, WsEventMessage } from '@nessie/runtime'
import type { UoaSessionIdentity, WsScope } from '@nessie/schemas'

/**
 * The subset of a Node `ServerResponse` an SSE connection writes through. Named
 * structurally rather than imported: nothing here hosts or dials HTTP, and the
 * api tree bans `node:http` so a request client cannot slip past the egress
 * boundary under cover of a response type.
 */
export type SseResponseSink = {
  once: (event: 'drain', listener: () => void) => unknown
  write: (chunk: string) => boolean
  /**
   * A drain ends the stream itself (see `endSseConnectionForShutdown`). Both
   * members are optional because only a real `ServerResponse` — which every
   * production connection is — carries them; a test double that registers a
   * connection to observe delivery is never drained.
   */
  end?: () => unknown
  writableEnded?: boolean
}

/**
 * Connection bookkeeping and the LISTEN-side fan-out, split out of `hub.ts` so
 * neither file breaches the 500-line cap (AGENTS.md). `hub.ts` owns the
 * transport, the pool and the connect/hydrate lifecycle; this file owns who a
 * given notification is allowed to reach.
 */

export type ThreadSseConnection = {
  kind: 'thread'
  lastSequence: number
  pending: Extract<RealtimeNotificationPayload, { kind: 'sse' }>[]
  response: SseResponseSink
  hydrating: boolean
  // True while the socket's write buffer is backed up. Ephemeral events are
  // dropped for the duration instead of queued: they carry no sequence, so
  // memory spent holding them buys nothing a re-bootstrap does not.
  saturated: boolean
  threadId: string
  /**
   * The person the stream belongs to, so the channel behind the thread can be
   * re-authorized on every event the way the ws/user-sse branches already
   * re-authorize theirs. Null when the route registered the connection by
   * thread id alone, in which case no recheck is possible for it.
   */
  viewer: { organizationId: string; teamId?: string; userId: string } | null
  /** Resolved once — a thread does not change channels. */
  channelId: string | null
}

export type AddThreadSseConnectionInput = {
  kind: 'thread'
  organizationId: string
  /**
   * The team the session had selected when the connection opened. A channel
   * event is delivered only for a channel of that team, even when it was
   * broadcast on the organisation scope. Every route registers it; absent, no
   * channel event reaches the connection.
   */
  teamId?: string
  threadId: string
  userId: string
}

export type UserSseConnection = {
  kind: 'user'
  channelIds: Set<string>
  hydrating: boolean
  lastEventId: bigint
  organizationId: string
  pending: RealtimeReplayEvent[]
  response: SseResponseSink
  scopes: WsScope[]
  /**
   * The team the session had selected when the connection opened. A channel
   * event is delivered only for a channel of that team, even when it was
   * broadcast on the organisation scope. Every route registers it; absent, no
   * channel event reaches the connection.
   */
  teamId?: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

export type SseConnection = ThreadSseConnection | UserSseConnection

export type { DocumentSseConnection } from './document-lane.js'

export type WsConnection = {
  directoryInitializing?: boolean
  directoryReady?: Promise<void>
  directoryEventId?: bigint
  directoryRecovering?: boolean
  directoryPending?: Array<{ eventId: bigint; message: WsEventMessage }>
  // Closing the socket is the route's business — the hub only tracks the
  // connection — but a drain has to reach the socket itself, so the registrant
  // hands over a closer alongside the sender.
  close: (code: number, reason: string) => void
  organizationId: string
  scopes: WsScope[]
  send: (message: WsEventMessage) => void
  /**
   * The team the session had selected when the connection opened. A channel
   * event is delivered only for a channel of that team, even when it was
   * broadcast on the organisation scope. Every route registers it; absent, no
   * channel event reaches the connection.
   */
  teamId?: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

export type AddUserSseConnectionInput = {
  kind: 'user'
  channelIds: string[]
  organizationId: string
  scopes: WsScope[]
  /**
   * The team the session had selected when the connection opened. A channel
   * event is delivered only for a channel of that team, even when it was
   * broadcast on the organisation scope. Every route registers it; absent, no
   * channel event reaches the connection.
   */
  teamId?: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

