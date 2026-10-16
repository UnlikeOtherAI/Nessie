import { createRealtimeDeliveryRouting, type RealtimeReplayEvent, type WsEventMessage } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'
import type { UserSseConnection } from './notification-delivery.js'
import { isWsNotificationAddressed } from './ws-delivery-authorization.js'
import type { RealtimeFanOutLogger } from './watermark.js'

export const formatUserSseEvent = (event: RealtimeReplayEvent) =>
  `id: ${event.id.toString()}\nevent: ${event.eventType}\ndata: ${JSON.stringify(event.payload)}\n\n`

export const formatLiveUserSseEvent = (message: WsEventMessage) =>
  `event: ${message.event}\ndata: ${JSON.stringify(message)}\n\n`

export type UserReplayVerdict = 'delivered' | 'denied' | 'uncertain'
export type LegacyCallReplay = {
  prepare: (events: RealtimeReplayEvent[]) => Promise<void>
  authorize: (event: RealtimeReplayEvent) => Promise<WsScope[] | null>
}
type LiveEvent = { message: WsEventMessage; scopes: WsScope[] }

/** The user lane's ordered write owner, shared by replay, queued and live delivery. */
export const createUserReplayDelivery = (input: {
  connections: Set<UserSseConnection>
  logger: RealtimeFanOutLogger
  createLegacyCallReplay?: (connection: UserSseConnection) => LegacyCallReplay
  shouldDeliverEvent: (connection: UserSseConnection, message: WsEventMessage, scopes: WsScope[]) => Promise<boolean>
}) => {
  const queues = new WeakMap<UserSseConnection, Promise<void>>()
  const alive = (connection: UserSseConnection) => input.connections.has(connection)
    && !connection.response.writableEnded

  const messageOf = (event: RealtimeReplayEvent): WsEventMessage | null => {
    const value = event.payload
    if (!value || typeof value !== 'object' || !('type' in value) || value.type !== 'event'
      || !('event' in value) || value.event !== event.eventType
      || !('ts' in value) || typeof value.ts !== 'string' || !('data' in value)) return null
    return { type: 'event', event: event.eventType, ts: value.ts, data: value.data }
  }

  const deliverReplayEvent = async (
    connection: UserSseConnection, event: RealtimeReplayEvent, fromLive = false, legacyCall?: LegacyCallReplay,
  ): Promise<UserReplayVerdict> => {
    if (!alive(connection) || event.id <= connection.lastEventId) return 'denied'
    const message = messageOf(event)
    const routing = event.deliveryRouting
    // Never reconstruct a full scope set from the first-channel/recipient columns.
    if (!message) return 'uncertain'
    const scopes = routing?.scopes ?? await legacyCall?.authorize(event)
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
    connection: UserSseConnection, legacyCall?: LegacyCallReplay,
  ): Promise<boolean> => {
    let uncertain = false
    while (alive(connection) && (connection.pending.length || connection.pendingLive?.length)) {
      const batch = connection.pending
      const live = connection.pendingLive ?? []
      connection.pending = []
      connection.pendingLive = []
      batch.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
      for (const event of batch) {
        uncertain = await deliverReplayEvent(connection, event, false, legacyCall) === 'uncertain' || uncertain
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
        await deliverReplayEvent(connection, replay, true)
      } else await deliverLiveOnly(connection, event, true)
    }).catch((error: unknown) => {
      input.connections.delete(connection)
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
    const legacy = input.createLegacyCallReplay?.(connection)
    return {
      prepare: async (events: RealtimeReplayEvent[]) => { await legacy?.prepare(events) },
      deliver: (event: RealtimeReplayEvent) => deliverReplayEvent(connection, event, false, legacy),
      finish: () => finishUserHydration(connection, legacy),
    }
  }
  return { createUserReplaySession, deliverReplayEvent, eventFromLive, finishUserHydration, queueLiveEvent }
}
