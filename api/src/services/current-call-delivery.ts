import type { PrismaClient } from '@prisma/client'
import type { RealtimeReplayEvent, WsEventMessage } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'
import { REALTIME_ENTITLEMENT_TTL_MS } from '../realtime/delivery-entitlements.js'
import { callInviteSubject, canDeliverCurrentCall, isCallDeliveryEvent, loadCallDeliveryRecords,
  parseCallDeliveryEvent, type CallDeliveryEvent, type CallDeliveryIdentity,
  type CallDeliveryRecord } from './call-delivery-records.js'
import { legacyCallScopes, parseLegacyCallRouting } from './legacy-call-routing.js'

const MAX_LIVE_CALL_RECORDS = 128
type LiveRecord = { value: CallDeliveryRecord | undefined; expiresAt: number; revision: number;
  checkedRevision: number; subjects: Set<string> }
type Replay = { records: Map<string, CallDeliveryRecord>; messages: Set<string>;
  legacy: Map<bigint, CallDeliveryEvent>; expiresAt: number; expired: boolean }
export type CurrentCallDelivery = ReturnType<typeof createCurrentCallDelivery>
const keyOf = (event: CallDeliveryEvent) => JSON.stringify({ event: event.event, data: event.data })

/** One connection's current calls authority: ephemeral replay plus bounded live resources. */
export const createCurrentCallDelivery = (prisma: Pick<PrismaClient, 'call'>, actor: CallDeliveryIdentity,
  now = Date.now) => {
  // Retain only identity references, never the connection/socket passed by a caller.
  const identity = { organizationId: actor.organizationId, userId: actor.userId, teamId: actor.teamId }
  const live = new Map<string, LiveRecord>()
  const inFlight = new Map<string, Promise<LiveRecord | undefined>>()
  let replay: Replay | undefined
  let liveTimer: ReturnType<typeof setTimeout> | undefined
  let replayTimer: ReturnType<typeof setTimeout> | undefined
  let recovery = false
  let disposed = false
  const clearReplay = (value: Replay) => {
    value.records.clear(); value.messages.clear(); value.legacy.clear(); value.expired = true
  }
  const expireReplay = () => {
    if (replay && now() >= replay.expiresAt) { clearReplay(replay); recovery = true }
  }
  const scheduleReplayExpiry = (current: Replay) => {
    replayTimer = setTimeout(() => {
      expireReplay()
      if (replay === current && !current.expired) scheduleReplayExpiry(current)
    }, Math.max(1, current.expiresAt - now()))
    replayTimer.unref()
  }
  const sweepLive = () => {
    for (const [id, entry] of live) if (entry.expiresAt <= now()) live.delete(id)
  }
  const scheduleLiveExpiry = () => {
    if (liveTimer) clearTimeout(liveTimer)
    liveTimer = undefined
    if (!live.size || disposed) return
    const expiresAt = Math.min(...[...live.values()].map((entry) => entry.expiresAt))
    liveTimer = setTimeout(() => { liveTimer = undefined; sweepLive(); scheduleLiveExpiry() },
      Math.max(1, expiresAt - now()))
    liveTimer.unref()
  }
  const beginReplay = async (events: RealtimeReplayEvent[]) => {
    if (disposed) return
    if (replayTimer) clearTimeout(replayTimer)
    if (replay) clearReplay(replay)
    const current: Replay = { records: new Map(), messages: new Set(), legacy: new Map(),
      expiresAt: now() + REALTIME_ENTITLEMENT_TTL_MS, expired: false }
    replay = current
    recovery = false
    const calls: CallDeliveryEvent[] = []
    for (const event of events) {
      const legacy = parseLegacyCallRouting(event, identity)
      const call = legacy ?? (event.deliveryRouting ? parseCallDeliveryEvent(event.payload) : null)
      if (!call || call.event !== event.eventType) continue
      calls.push(call)
      current.messages.add(keyOf(call))
      if (legacy) current.legacy.set(event.id, legacy)
    }
    scheduleReplayExpiry(current)
    const records = await loadCallDeliveryRecords(prisma, identity, calls)
    if (disposed || replay !== current || current.expired || now() >= current.expiresAt) {
      records.clear(); clearReplay(current); recovery = true
    } else current.records = records
  }
  const loadLive = async (event: CallDeliveryEvent): Promise<LiveRecord | undefined> => {
    if (disposed) return undefined
    sweepLive()
    const id = event.data.callId
    const subject = callInviteSubject(event, identity)
    const cached = live.get(id)
    if (cached && (cached.revision >= event.data.revision || cached.checkedRevision === event.data.revision)
      && cached.subjects.has(subject)) {
      live.delete(id); live.set(id, cached)
      return cached
    }
    // Share an in-flight resource read, then re-check its revision and subject
    // coverage. A newer event must never inherit an older query's authority.
    const sameCall = inFlight.get(id)
    const pending = sameCall ?? (inFlight.size >= MAX_LIVE_CALL_RECORDS
      ? inFlight.values().next().value : undefined)
    if (pending) {
      await pending
      if (sameCall && !live.has(id)) return undefined
      return loadLive(event)
    }
    const query = (async () => {
      const expiresAt = now() + REALTIME_ENTITLEMENT_TTL_MS
      const value = (await loadCallDeliveryRecords(prisma, identity, [event])).get(id)
      if (disposed || now() >= expiresAt) { recovery = true; return undefined }
      // A fresh selected projection replaces, rather than widens, the old receipt.
      live.delete(id)
      const receipt: LiveRecord = { value, expiresAt, revision: value?.revision ?? 0,
        checkedRevision: event.data.revision, subjects: new Set([identity.userId, subject]) }
      live.set(id, receipt)
      while (live.size > MAX_LIVE_CALL_RECORDS) live.delete(live.keys().next().value!)
      scheduleLiveExpiry()
      return receipt
    })()
    inFlight.set(id, query)
    try { return await query } finally { if (inFlight.get(id) === query) inFlight.delete(id) }
  }
  const authorize = async (message: WsEventMessage): Promise<boolean> => {
    if (!isCallDeliveryEvent(message.event)) return true
    if (disposed) return false
    const event = parseCallDeliveryEvent(message)
    if (!event) return false
    expireReplay()
    if (replay?.expired) { recovery = true; return false }
    let value: CallDeliveryRecord | undefined
    if (replay?.messages.has(keyOf(event))) value = replay.records.get(event.data.callId)
    else {
      const receipt = await loadLive(event)
      if (receipt && now() >= receipt.expiresAt) { recovery = true; return false }
      value = receipt?.value
    }
    expireReplay()
    if (replay?.expired) { recovery = true; return false }
    return !disposed && canDeliverCurrentCall(identity, event, value, now())
  }
  const legacyScopes = async (event: RealtimeReplayEvent): Promise<WsScope[] | null> => {
    expireReplay()
    const call = replay?.legacy.get(event.id)
    return call && !replay?.expired
      && canDeliverCurrentCall(identity, call, replay?.records.get(call.data.callId), now(), true)
      ? legacyCallScopes(call, identity) : null
  }
  const takeRecoveryRequest = () => { const requested = recovery; recovery = false; return requested }
  const finishReplay = () => {
    expireReplay()
    if (replay) clearReplay(replay)
    replay = undefined
    if (replayTimer) clearTimeout(replayTimer)
    replayTimer = undefined
    return takeRecoveryRequest()
  }
  const dispose = () => {
    disposed = true
    finishReplay(); live.clear(); inFlight.clear()
    if (liveTimer) clearTimeout(liveTimer)
    liveTimer = undefined
  }
  return { beginReplay, authorize, legacyScopes, finishReplay, takeRecoveryRequest, dispose }
}
