import type { PrismaClient } from '@prisma/client'
import type { TriggerHealthAlertJobPayload } from '@nessie/schemas'
import { hasLiveTeamEntitlement } from '@nessie/runtime'
import { installHooksFor, listNotificationOrganizationAdmins,
  type NotificationRecipientDeps } from '@nessie/team-admin'
import type { PushPayload, WebPushCredentials } from '@nessie/push'
import { shouldSuppressPushForPreferences } from './push-preferences.js'
import { defaultPushRetryDelayMs } from './push-retry.js'
import { formatPushCopy } from './push-notification-copy.js'
import {
  deliverToRecipients,
  loadPushCredentials,
  type PushDeliveryPrisma,
  type PushDispatchSummary,
  type PushSenders,
} from './push-delivery-core.js'

/**
 * Worker consumer for the `trigger.health-alert` topic: a scheduled trigger has
 * become non-runnable, and somebody has to be told.
 *
 * This is the fix for the failure mode that motivated the whole change — a
 * schedule that stopped firing and told nobody for 19 days, discoverable only by
 * opening the Triggers page and reading a delivery row. Unattended run failures
 * deliberately post nothing to chat (a 15-minute sweep that cannot reach its
 * provider would otherwise write the same apology four times an hour), so the
 * signal has to be an alert rather than a message: durable in the bell, pushed
 * once, and never repeated while the trigger sits in the same broken state.
 */

export type TriggerHealthDispatchPrisma = PushDeliveryPrisma &
  Pick<PrismaClient, 'agentTrigger' | 'organization' | 'organizationMember' | 'organizationPrincipal'
    | 'productAccountLink' | 'team' | 'teamMember' | 'user' | 'userAlert'>

export type TriggerHealthDispatchDeps = {
  prisma: TriggerHealthDispatchPrisma
  encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput
  webPush?: WebPushCredentials
  senders?: PushSenders
  now?: () => Date
  retryDelayMs?: (completedAttempt: number) => number
  notificationRoster?: NotificationRecipientDeps
  hasTeamEntitlement?: typeof hasLiveTeamEntitlement
}

type TriggerContext = {
  agentOwnerUserId: string | null
  agentVisibility: 'private' | 'team' | null
  /** An internal event's trigger: its event and scope, for the event's own recipients. */
  internalEvent: { eventName: string; scopeRef: string } | null
  name: string
  organizationId: string
  ownerUserId: string | null
  teamId: string | null
}

/** Who is told, which Clients channel the alert names, and where it leads. */
type Recipients = { userIds: string[]; commsEndpointId: string | null; path: string }

const TRIGGERS_PATH = '/admin/automations?tab=triggers'

/**
 * The trigger, its organisation, and the person who created it.
 *
 * Ownership comes from the server-owned `config.launchOrigin.userId` — the same
 * immutable tuple the fire path replays — not from whoever last edited the row.
 */
const loadTriggerContext = async (
  prisma: TriggerHealthDispatchPrisma,
  triggerId: string,
): Promise<TriggerContext | null> => {
  const trigger = await prisma.agentTrigger.findUnique({
    where: { id: triggerId },
    select: {
      agent: {
        select: {
          organizationId: true,
          ownerUserId: true,
          visibility: true,
          teamId: true,
        },
      },
      config: true,
      eventName: true,
      name: true,
      scopeRef: true,
      scopeProject: { select: { organizationId: true, teamId: true } },
      targetChannel: { select: { organizationId: true, teamId: true } },
      workflowInstallation: { select: { organizationId: true, teamId: true } },
    },
  })
  if (!trigger) return null

  const organizationId =
    trigger.agent?.organizationId
    ?? trigger.targetChannel?.organizationId
    ?? trigger.workflowInstallation?.organizationId
    ?? trigger.scopeProject?.organizationId
  if (!organizationId) return null

  const config = trigger.config
  const launchOrigin =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>)['launchOrigin']
      : null
  const ownerUserId =
    launchOrigin && typeof launchOrigin === 'object' && !Array.isArray(launchOrigin)
      ? (launchOrigin as Record<string, unknown>)['userId']
      : null

  return {
    agentOwnerUserId: trigger.agent?.ownerUserId ?? null,
    agentVisibility: trigger.agent?.visibility ?? null,
    internalEvent: trigger.eventName && trigger.scopeRef
      ? { eventName: trigger.eventName, scopeRef: trigger.scopeRef }
      : null,
    name: trigger.name ?? 'Scheduled task',
    organizationId,
    ownerUserId: typeof ownerUserId === 'string' ? ownerUserId : null,
    teamId: trigger.agent?.teamId
      ?? trigger.targetChannel?.teamId
      ?? trigger.workflowInstallation?.teamId
      ?? trigger.scopeProject?.teamId
      ?? null,
  }
}

/**
 * Who is told: the organisation's active owners, except a private agent's
 * active owner alone.
 *
 * Triggers are owner-managed end to end — creating, listing, and the Triggers
 * page itself all require owner — so the creator of a schedule was an owner when
 * they made it, and owners and admins can both see the failure and
 * repair it. Notifying a since-demoted creator would send them to a page that
 * answers "Owner or admin access required", which is a worse outcome than not notifying
 * them: an alert whose link is a wall trains people to ignore alerts.
 */
const resolveRecipientUserIds = async (
  prisma: TriggerHealthDispatchPrisma,
  context: TriggerContext,
  notificationRoster: NotificationRecipientDeps,
  teamEntitlement: typeof hasLiveTeamEntitlement = hasLiveTeamEntitlement,
): Promise<string[]> => {
  if (context.agentVisibility === 'private') {
    const ownerUserId = context.agentOwnerUserId ?? context.ownerUserId
    if (!ownerUserId || !context.teamId) return []
    return await teamEntitlement(prisma, {
      organizationId: context.organizationId,
      teamId: context.teamId,
      userId: ownerUserId,
    }) ? [ownerUserId] : []
  }

  return listNotificationOrganizationAdmins(prisma, {
    organizationId: context.organizationId,
    ...(context.teamId ? { teamId: context.teamId } : {}),
  }, notificationRoster)
}

/**
 * An internal event's trigger is told to whoever its event's install hook
 * names (`healthRecipients`, docs/standards/internal-events.md → "Hooks") —
 * the managers of a Clients channel, with the channel on the alert and its
 * page as the link — because a person who installed it without owning the
 * organisation could never reach the organisation-management Triggers page. Every other
 * trigger, and an event with no such hook, is told as above.
 */
const resolveRecipients = async (
  prisma: TriggerHealthDispatchPrisma,
  triggerId: string,
  context: TriggerContext,
  notificationRoster: NotificationRecipientDeps,
  teamEntitlement: typeof hasLiveTeamEntitlement,
): Promise<Recipients> => {
  const hook = context.internalEvent ? installHooksFor(context.internalEvent.eventName).healthRecipients : undefined
  if (hook && context.internalEvent) {
    // The dispatcher is handed the worker's own client; the narrowed type is
    // what the push delivery needs of it, not all it is.
    return hook(prisma as unknown as PrismaClient, {
      id: triggerId, organizationId: context.organizationId, scopeRef: context.internalEvent.scopeRef,
    })
  }
  return { userIds: await resolveRecipientUserIds(prisma, context, notificationRoster, teamEntitlement),
    commsEndpointId: null, path: TRIGGERS_PATH }
}

const buildAlertPayload = (
  payload: TriggerHealthAlertJobPayload,
  context: TriggerContext,
  path: string,
): PushPayload => ({
  title:
    payload.status === 'needs_reauthorization'
      ? `${context.name} needs reauthorizing`
      : `${context.name} stopped running`,
  // Deliberately generic: the specific cause lives on the trigger row behind
  // the deep link, so a lock-screen notification never carries a raw error.
  body:
    payload.status === 'needs_reauthorization'
      ? 'It can no longer prove the identity it was created with, so it has stopped.'
      : 'It cannot run and has stopped. Open it to see what needs fixing.',
  data: {
    kind: 'trigger_health',
    reason: payload.reason,
    triggerId: payload.triggerId,
    url: path,
  },
  collapseId: `trigger-health:${payload.triggerId}`,
})

export const handleTriggerHealthAlert = async (
  deps: TriggerHealthDispatchDeps,
  payload: TriggerHealthAlertJobPayload,
): Promise<PushDispatchSummary> => {
  const summary: PushDispatchSummary = { sent: 0, failed: 0, pruned: 0 }
  const context = await loadTriggerContext(deps.prisma, payload.triggerId)
  if (!context) {
    return summary
  }

  const recipients = await resolveRecipients(deps.prisma, payload.triggerId, context,
    deps.notificationRoster ?? {}, deps.hasTeamEntitlement ?? hasLiveTeamEntitlement)
  const recipientIds = [...new Set(recipients.userIds)]
  if (recipientIds.length === 0) {
    return summary
  }

  // The durable half, written first and independently of push. A push can be
  // missed, silenced, or never registered; the bell is what guarantees the
  // failure is visible at all. `event_key` carries the health revision and
  // `user_alerts` is unique on (user_id, event_key), so a redelivered job or a
  // repeat failure in the same state cannot produce a second row.
  const eventKey = `trigger-health:${payload.triggerId}:${payload.healthRevision}`
  await deps.prisma.userAlert.createMany({
    data: recipientIds.map((userId) => ({
      eventKey,
      kind: 'trigger_health' as const,
      organizationId: context.organizationId,
      triggerId: payload.triggerId,
      ...(recipients.commsEndpointId ? { commsEndpointId: recipients.commsEndpointId } : {}),
      userId,
    })),
    skipDuplicates: true,
  })

  const { apnsCreds, fcmCreds } = await loadPushCredentials(deps)
  if (!apnsCreds && !fcmCreds && !deps.webPush) {
    return summary
  }

  const users = await deps.prisma.user.findMany({
    where: { id: { in: recipientIds } },
    select: { id: true, preferences: true },
  })
  const now = deps.now?.() ?? new Date()
  const pushableIds = users
    .filter((user) => !shouldSuppressPushForPreferences(user.preferences, now, 'triggerHealth'))
    .map((user) => user.id)
  if (pushableIds.length === 0) {
    return summary
  }

  const delivered = await deliverToRecipients({
    prisma: deps.prisma,
    apnsCreds,
    fcmCreds,
    ...(deps.webPush ? { webPush: deps.webPush } : {}),
    ...(deps.senders ? { senders: deps.senders } : {}),
    retryDelayMs: deps.retryDelayMs ?? defaultPushRetryDelayMs,
    payload: buildAlertPayload(payload, context, recipients.path),
    payloadForLocale: (locale) => ({
      ...buildAlertPayload(payload, context, recipients.path),
      title: formatPushCopy(locale, payload.status === 'needs_reauthorization' ? 'triggerReauthTitle' : 'triggerStoppedTitle', {
        name: context.name,
      }),
      body: formatPushCopy(locale, payload.status === 'needs_reauthorization' ? 'triggerReauthBody' : 'triggerStoppedBody'),
    }),
    recipientIds: pushableIds,
    organizationId: context.organizationId,
    deepLinkUrl: recipients.path,
    messageId: null,
    // `healthRevision` identifies the specific failure — the same fact this
    // topic's enqueue key uses — so a schedule that keeps failing the same way
    // still notifies once and a genuinely new failure still notifies.
    notificationKey: `push:trigger-health:${payload.triggerId}:${payload.healthRevision}`,
    surface: { kind: 'triggers' },
    now: deps.now ?? (() => new Date()),
  })
  summary.sent += delivered.sent
  summary.failed += delivered.failed
  summary.pruned += delivered.pruned

  console.log('[trigger-health-alert] done', {
    reason: payload.reason,
    recipients: pushableIds.length,
    status: payload.status,
    triggerId: payload.triggerId,
  })

  return summary
}
