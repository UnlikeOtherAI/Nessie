import { randomBytes } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import { sendFcmData, sendLiveActivity, type ApnsCredentials, type FcmCredentials, type FcmDataMessage,
  type LiveActivityPush, type PushResult, type PushTarget } from '@nessie/push'
import type { LiveProgressContent } from '@nessie/schemas'
import { liveProgressPath } from '@nessie/team-admin'

import type { LoadedPushCredentials } from '../push-credentials.js'
import { safeFcmFetch } from '../push-delivery-core.js'

/**
 * Putting one live progress on one phone (docs/standards/live-progress.md).
 *
 * An iPhone is started through the app's push-to-start token and from then on
 * updated through the activity's own token, which it reports once it has one.
 * Android is sent the whole state every time and draws its own notification,
 * so an update that finds nothing on the phone shows it all the same.
 */

/** The name of the Swift type (`NessieLiveProgressAttributes.swift`). */
const ACTIVITY_ATTRIBUTES = 'NessieLiveProgressAttributes'
/** What `NessieMessagingService.kt` recognises its own messages by. */
const ANDROID_KIND = 'live_progress'
/** iOS ends an activity by itself after eight hours, and leaves what it last showed there. It is replaced before. */
const ACTIVITY_LIFE_MS = 7.75 * 60 * 60_000
const DELIVER_WITHIN_MS = 8 * 60 * 60_000
/** How long the finished state stays on the Lock Screen. */
const FINISHED_SHOWN_MS = 60 * 60_000

export const liveProgressDeviceSelect = {
  id: true, reportKey: true, activityToken: true, startedAt: true, sentRevision: true, sentWords: true,
  deviceToken: { select: { id: true, platform: true, token: true, apnsEnvironment: true, liveActivityStartToken: true,
    liveProgress: true, userId: true, organizationId: true, uoaIdentity: true, inactiveAt: true } },
} satisfies Prisma.LiveProgressDeviceSelect

export type LiveProgressDeviceRow = Prisma.LiveProgressDeviceGetPayload<{ select: typeof liveProgressDeviceSelect }>

export type LiveProgressSenders = {
  activity: (creds: ApnsCredentials, target: PushTarget, push: LiveActivityPush) => Promise<PushResult>
  android: (creds: FcmCredentials, target: PushTarget, message: FcmDataMessage) => Promise<PushResult>
}

export const liveProgressSenders: LiveProgressSenders = {
  activity: sendLiveActivity,
  android: (creds, target, message) => sendFcmData(creds, target, message, safeFcmFetch),
}

export type LiveProgressDeliveryDeps = {
  prisma: PrismaClient
  credentials: LoadedPushCredentials
  senders: LiveProgressSenders
}

export type LiveProgressDelivery = {
  id: string
  agentName: string
  channelId: string
  threadId: string
  /** What this person's phones may show of it. */
  content: LiveProgressContent
  changedAt: Date
  revision: number
  /** Whether `content` has its words: a person who hides message text is sent the same revision again without them. */
  words: boolean
  ended: boolean
  /** Ended by the person, or not theirs to see any more: nothing of it stays on the phone. */
  removed: boolean
  /** More than a count moved, so the phone shows it at once. */
  urgent: boolean
  now: Date
}

/** `retry`: the provider could not take it now. Everything else is settled until the next change. */
export type LiveProgressDeliveryOutcome = 'settled' | 'retry'

/** The state without its words, for somebody who hides message text or may no longer read the work. */
export const withoutWords = (content: LiveProgressContent): LiveProgressContent =>
  ({ ...content, title: null, detail: null, detailKey: null, stepUnit: null })

const contentState = (delivery: LiveProgressDelivery): Record<string, unknown> =>
  ({ ...delivery.content, changedAt: Math.floor(delivery.changedAt.getTime() / 1000) })

/** Spoken by an Apple Watch on the start; the phone draws the activity itself. */
const startAlert = ({ agentName, content }: LiveProgressDelivery): { title: string; body: string } => ({
  title: agentName,
  body: content.title ?? (content.total > 0 ? `${content.done}/${content.total}` : agentName),
})

const close = (deps: LiveProgressDeliveryDeps, device: LiveProgressDeviceRow, now: Date) =>
  deps.prisma.liveProgressDevice.updateMany({ where: { id: device.id }, data: { endedAt: now } })

const sent = (deps: LiveProgressDeliveryDeps, device: LiveProgressDeviceRow, delivery: LiveProgressDelivery) =>
  deps.prisma.liveProgressDevice.updateMany({ where: { id: device.id },
    data: { sentRevision: delivery.revision, sentWords: delivery.words, startedAt: device.startedAt ?? delivery.now,
      ...(delivery.ended ? { endedAt: delivery.now } : {}) } })

const holds = (device: LiveProgressDeviceRow, delivery: LiveProgressDelivery): boolean =>
  device.sentRevision === delivery.revision && device.sentWords === delivery.words

/** Close to the age at which iOS ends it, whether or not the work moved since. */
const isLapsing = ({ deviceToken, startedAt }: LiveProgressDeviceRow, now: Date): boolean =>
  deviceToken.platform === 'ios' && startedAt !== null && now.getTime() - startedAt.getTime() >= ACTIVITY_LIFE_MS

const startActivity = async (
  deps: LiveProgressDeliveryDeps, creds: ApnsCredentials, device: LiveProgressDeviceRow, delivery: LiveProgressDelivery,
): Promise<LiveProgressDeliveryOutcome> => {
  const startToken = device.deviceToken.liveActivityStartToken
  if (delivery.ended || !startToken) {
    await close(deps, device, delivery.now)
    return 'settled'
  }
  // Claimed before it is sent: two workers, or a crash in between, never start two.
  const claimed = await deps.prisma.liveProgressDevice.updateMany({
    where: { id: device.id, startedAt: null, endedAt: null }, data: { startedAt: delivery.now } })
  if (claimed.count === 0) return 'settled'
  const result = await deps.senders.activity(creds, { token: startToken }, {
    event: 'start', at: delivery.now, expiresAt: new Date(delivery.now.getTime() + DELIVER_WITHIN_MS),
    urgent: true, contentState: contentState(delivery), alert: startAlert(delivery),
    attributesType: ACTIVITY_ATTRIBUTES,
    attributes: { progressId: delivery.id, agentName: delivery.agentName, path: liveProgressPath(delivery),
      key: device.reportKey },
  })
  if (result.ok) {
    await deps.prisma.liveProgressDevice.updateMany({ where: { id: device.id },
      data: { sentRevision: delivery.revision, sentWords: delivery.words } })
    return 'settled'
  }
  if (result.deadToken) {
    // The app registers the next token iOS gives it; until then this iPhone cannot be started.
    await deps.prisma.deviceToken.updateMany({
      where: { id: device.deviceToken.id, liveActivityStartToken: startToken },
      data: { liveActivityStartToken: null } })
    await close(deps, device, delivery.now)
    return 'settled'
  }
  await deps.prisma.liveProgressDevice.updateMany({ where: { id: device.id, activityToken: null },
    data: { startedAt: null } })
  return 'retry'
}

/** Takes the activity away and starts the next one in its place. */
const renewActivity = async (
  deps: LiveProgressDeliveryDeps, creds: ApnsCredentials, device: LiveProgressDeviceRow, delivery: LiveProgressDelivery,
): Promise<LiveProgressDeliveryOutcome> => {
  // The old activity's key says nothing any more, so its going away is not taken for a swipe.
  const reportKey = randomBytes(32).toString('base64url')
  const claimed = await deps.prisma.liveProgressDevice.updateMany({
    where: { id: device.id, reportKey: device.reportKey, endedAt: null }, data: { reportKey } })
  if (claimed.count === 0) return 'settled'
  if (device.activityToken) {
    const result = await deps.senders.activity(creds, { token: device.activityToken }, { event: 'end',
      at: delivery.now, expiresAt: new Date(delivery.now.getTime() + DELIVER_WITHIN_MS),
      contentState: contentState(delivery), urgent: true, dismissAt: delivery.now })
    if (!result.ok && !result.deadToken) return 'retry'
  }
  const none = { activityToken: null, startedAt: null, sentRevision: null }
  await deps.prisma.liveProgressDevice.updateMany({ where: { id: device.id }, data: none })
  return startActivity(deps, creds, { ...device, ...none, reportKey }, delivery)
}

const deliverToIphone = async (
  deps: LiveProgressDeliveryDeps, creds: ApnsCredentials, device: LiveProgressDeviceRow, delivery: LiveProgressDelivery,
): Promise<LiveProgressDeliveryOutcome> => {
  if (!device.startedAt) return startActivity(deps, creds, device, delivery)
  if (!delivery.ended && isLapsing(device, delivery.now)) return renewActivity(deps, creds, device, delivery)
  // Not reported yet: the report asks for this again (`reportLiveProgressDevice`).
  if (!device.activityToken) return 'settled'
  const push = { at: delivery.now, expiresAt: new Date(delivery.now.getTime() + DELIVER_WITHIN_MS),
    contentState: contentState(delivery), urgent: delivery.urgent || device.sentWords !== delivery.words }
  const result = await deps.senders.activity(creds, { token: device.activityToken }, delivery.ended
    ? { ...push, event: 'end', urgent: true,
      dismissAt: delivery.removed ? delivery.now : new Date(delivery.now.getTime() + FINISHED_SHOWN_MS) }
    : { ...push, event: 'update' })
  if (result.ok) {
    await sent(deps, device, delivery)
    return 'settled'
  }
  if (!result.deadToken) return 'retry'
  await close(deps, device, delivery.now)
  return 'settled'
}

const deliverToAndroid = async (
  deps: LiveProgressDeliveryDeps, creds: FcmCredentials, device: LiveProgressDeviceRow, delivery: LiveProgressDelivery,
): Promise<LiveProgressDeliveryOutcome> => {
  const result = await deps.senders.android(creds, { token: device.deviceToken.token }, {
    collapseKey: `live-progress-${delivery.id}`,
    ttlSeconds: DELIVER_WITHIN_MS / 1000,
    data: {
      kind: ANDROID_KIND, id: delivery.id, key: device.reportKey, agentName: delivery.agentName,
      path: liveProgressPath(delivery), revision: String(delivery.revision), ended: String(delivery.ended),
      removed: String(delivery.removed),
      content: JSON.stringify(contentState(delivery)),
    },
  })
  if (result.ok) {
    await sent(deps, device, delivery)
    return 'settled'
  }
  if (!result.deadToken) return 'retry'
  await close(deps, device, delivery.now)
  return 'settled'
}

/** Bring one phone up to date. Does nothing where it already is. */
export const deliverLiveProgress = async (
  deps: LiveProgressDeliveryDeps, device: LiveProgressDeviceRow, delivery: LiveProgressDelivery,
): Promise<LiveProgressDeliveryOutcome> => {
  if (!delivery.ended && holds(device, delivery) && !isLapsing(device, delivery.now)) return 'settled'
  const { platform, apnsEnvironment } = device.deviceToken
  const { apnsCreds, fcmCreds } = deps.credentials
  if (platform === 'ios') {
    return apnsCreds
      ? deliverToIphone(deps, { ...apnsCreds, environment: apnsEnvironment ?? apnsCreds.environment }, device, delivery)
      : 'settled'
  }
  if (!fcmCreds) return 'settled'
  // It never showed there, so there is nothing to finish.
  if (delivery.ended && device.sentRevision === null) {
    await close(deps, device, delivery.now)
    return 'settled'
  }
  return deliverToAndroid(deps, fcmCreds, device, delivery)
}
