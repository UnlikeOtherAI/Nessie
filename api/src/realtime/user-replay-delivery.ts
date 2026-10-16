import { createRealtimeDeliveryRouting, type RealtimeReplayEvent, type WsEventMessage } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'
import type { UserSseConnection } from './notification-delivery.js'
import { isWsNotificationAddressed } from './ws-delivery-authorization.js'
import { createWatermarkDuplicateWarning, type RealtimeFanOutLogger } from './watermark.js'
import type { CurrentCallDelivery } from '../services/current-call-delivery.js'
import { formatRealtimeGapEvent } from './notification-delivery.js'

export const formatUserSseEvent = (event: RealtimeReplayEvent) =>
  `id: ${event.id.toString()}\nevent: ${event.eventType}\ndata: ${JSON.stringify(event.payload)}\n\n`

export const formatLiveUserSseEvent = (message: WsEventMessage) =>
  `event: ${message.event}\ndata: ${JSON.stringify(message)}\n\n`

export type UserReplayVerdict = 'delivered' | 'denied' | 'uncertain'
type LiveEvent = { message: WsEventMessage; scopes: WsScope[] }

/** The user lane's ordered write owner, shared by replay, queued and live delivery. */
export const createUserReplayDelivery = (input: {
  connections: Set<UserSseConnection>
  logger: RealtimeFanOutLogger
  callDeliveryFor: (connection: UserSseConnection) => CurrentCallDelivery | undefined
  disposeConnection: (connection: UserSseConnection) => void
  shouldDeliverEvent: (connection: UserSseConnection, message: WsEventMessage, scopes: WsScope[]) => Promise<boolean>
}) => {
  const queues = new WeakMap<UserSseConnection, Promise<void>>()
  const warnDuplicate = createWatermarkDuplicateWarning(input.logger)
  const skipDuplicateLiveEvent = (connection: UserSseConnection, event: RealtimeReplayEvent): boolean => {
    if (event.id > connection.lastEventId) return false
    warnDuplicate({ lane: 'user', userId: connection.userId,
      eventId: event.id.toString(), lastEventId: connection.lastEventId.toString() })
    return true
  }
  const alive = (connection: UserSseConnection) => input.connections.has(connection)
    && !connection.response.writableEnded

  const messageOf = (event: RealtimeReplayEvent): WsEventMessage | null => {
    const value = event.payload
    if (!value || typeof value !== 'object' || !('type' in value) || value.type !== 'event'
      || !('event' in value) || value.event !== event.eventType
      || !('ts' in value) || typeof value.ts !== 'string' || !('data' in value)) return null
    // Keep original fields for typed resource validation; do not hide unknown
    // stored metadata by reconstructing a smaller message before the check.
    return { ...value, type: 'event', event: event.eventType, ts: value.ts, data: value.data }
  }

  const deliverReplayEvent = async (
    connection: UserSseConnection, event: RealtimeReplayEvent, fromLive = false,
  ): Promise<UserReplayVerdict> => {
    if (!alive(connection) || event.id <= connection.lastEventId) return 'denied'
    const message = messageOf(event)
    const routing = event.deliveryRouting
    // Never reconstruct a full scope set from the first-channel/recipient columns.
    if (!message) return 'uncertain'
    const scopes = routing?.scopes ?? await input.callDeliveryFor(connection)?.legacyScopes(event)
    if (!scopes) return 'uncertain'
    const allowed = await input.shouldDeliverEvent(connection, message, scopes)
    if (!alive(connection) || event.id <= connection.lastEventId || !allowed) return 'denied'
    if (fromLive && connection.hydrating) {
      connection.pending.push(event)
      return 'denied'
    }
    connection.response.write(formatUserSseEvent(event))
    connection.lastEventId = event.id
    return 'delivered'
  }

  const deliverLiveOnly = async (connection: UserSseConnection, event: LiveEvent, fromLive = false): Promise<void> => {
    const allowed = await input.shouldDeliverEvent(connection, event.message, event.scopes)
    if (!alive(connection) || !allowed) return
    if (fromLive && connection.hydrating) (connection.pendingLive ??= []).push(event)
    else connection.response.write(formatLiveUserSseEvent(event.message))
  }

  const finishUserHydration = async (
    connection: UserSseConnection,
  ): Promise<boolean> => {
    let uncertain = false
    while (alive(connection) && (connection.pending.length || connection.pendingLive?.length)) {
      const batch = connection.pending
      const live = connection.pendingLive ?? []
      connection.pending = []
      connection.pendingLive = []
      batch.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
      for (const event of batch) {
        if (skipDuplicateLiveEvent(connection, event)) continue
        uncertain = await deliverReplayEvent(connection, event) === 'uncertain' || uncertain
        connection.scannedEventId = event.id > (connection.scannedEventId ?? 0n)
          ? event.id : connection.scannedEventId
      }
      for (const event of live) await deliverLiveOnly(connection, event)
    }
    connection.hydrating = false
    return uncertain
  }

  const queueLiveEvent = (
    connection: UserSseConnection, event: LiveEvent, replay: RealtimeReplayEvent | null,
  ): Promise<void> => {
    if (!alive(connection) || !isWsNotificationAddressed(connection.scopes, event.scopes)) return Promise.resolve()
    // Queue before the first await: concurrent entitlement checks must not put
    // an older id behind a newer write, or escape the bootstrap handoff.
    if (connection.hydrating) {
      if (replay) connection.pending.push(replay)
      else (connection.pendingLive ??= []).push(event)
      return Promise.resolve()
    }
    const queued = (queues.get(connection) ?? Promise.resolve()).then(async () => {
      if (!alive(connection)) return
      if (connection.hydrating) {
        if (replay) connection.pending.push(replay)
        else (connection.pendingLive ??= []).push(event)
      } else if (replay) {
        if (skipDuplicateLiveEvent(connection, replay)) return
        await deliverReplayEvent(connection, replay, true)
      } else await deliverLiveOnly(connection, event, true)
      if (!connection.hydrating && alive(connection)
        && input.callDeliveryFor(connection)?.takeRecoveryRequest()) {
        connection.response.write(formatRealtimeGapEvent('replay_unavailable'))
      }
    }).catch((error: unknown) => {
      input.connections.delete(connection)
      input.disposeConnection(connection)
      connection.pending = []
      connection.pendingLive = []
      connection.response.end?.()
      input.logger.warn({ err: String(error), lane: 'user', userId: connection.userId },
        'realtime delivery failed; retired the connection for reconnect recovery')
    })
    queues.set(connection, queued)
    return queued
  }

  const eventFromLive = (event: LiveEvent, id: bigint): RealtimeReplayEvent => ({
    id, channelId: null, recipientUserId: null, eventType: event.message.event,
    createdAt: new Date(event.message.ts), payload: event.message,
    deliveryRouting: createRealtimeDeliveryRouting(event.scopes), deliveryRoutingState: 'known',
  })

  const createUserReplaySession = (connection: UserSseConnection) => {
    const calls = input.callDeliveryFor(connection)
    return {
      prepare: async (events: RealtimeReplayEvent[]) => { await calls?.beginReplay(events) },
      deliver: (event: RealtimeReplayEvent) => deliverReplayEvent(connection, event),
      finish: async () => {
        const uncertain = await finishUserHydration(connection)
        return calls?.finishReplay() || uncertain
      },
      cleanup: () => { calls?.finishReplay() },
    }
  }
  return { createUserReplaySession, deliverReplayEvent, eventFromLive, finishUserHydration, queueLiveEvent }
}
