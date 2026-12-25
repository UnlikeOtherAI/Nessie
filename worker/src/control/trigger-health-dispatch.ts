import { createHash } from 'node:crypto'
import { pushEndpointCandidateIds } from './push-source-authority.js'
import type { PushAuthorityDeps } from './push-recipient-authority.js'
import type { PrismaClient } from '@prisma/client'
import { HumanAuthorizationOriginSchema, isAdminRole, type HumanAuthorizationOrigin, type TriggerHealthAlertJobPayload } from '@nessie/schemas'
import { installHooksFor } from '@nessie/team-admin'
import { QueueRetryAfterError } from '@nessie/runtime'
import { privateTriggerOwnerOf, triggerVisibilityOf, channelRoomTeamId, projectOwningTeamId } from '@nessie/db'
import type { PushPayload, WebPushCredentials } from '@nessie/push'
import { shouldSuppressPushForPreferences } from './push-preferences.js'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'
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
  Pick<PrismaClient, 'agentTrigger' | 'organizationMember' | 'teamMember' | 'user' | 'userAlert' | 'team' | 'project' | 'uoaAssuranceCredential'>

export type TriggerHealthDispatchDeps = PushAuthorityDeps & {
  prisma: TriggerHealthDispatchPrisma
  encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput
  webPush?: WebPushCredentials
  senders?: PushSenders
  now?: () => Date
  retryDelayMs?: (completedAttempt: number) => number
}

type TriggerContext = {
  agentOwnerUserId: string | null
  agentVisibility: 'private' | 'team' | null
  /** An internal event's trigger: its event and scope, for the event's own recipients. */
  internalEvent: { eventName: string; scopeRef: string } | null
  name: string
  organizationId: string
  teamId: string | null
  authorizer: HumanAuthorizationOrigin | undefined
  workflow: boolean
  configuredBy: string | null
  triggerOwnerUserId: string | null
  triggerVisibility: 'private' | 'team'
  healthRevision: number
  status: string
  visibilityRevision: string | null
}

/** Who is told, which Clients channel the alert names, and where it leads. */
type Recipients = { userIds: string[]; commsEndpointId: string | null; path: string }

const TRIGGERS_PATH = '/admin/automations?tab=triggers'

/**
 * The trigger, its organisation, and the person who created it.
 *
 * Private ownership follows the same stored identity as the trigger reader.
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
      agentId: true,
      config: true,
      eventName: true,
      healthRevision: true,
      name: true,
      scopeRef: true,
      status: true,
      targetChannel: { select: { organizationId: true, teamId: true, project: { select: { teamId: true } } } },
      type: true,
      workflowInstallation: { select: { organizationId: true, teamId: true, projectId: true,
        createdByActorType: true, createdByActorId: true,
        channel: { select: { organizationId: true, teamId: true, project: { select: { teamId: true } } } },
      } },
    },
  })
  if (!trigger) return null

  const organizationId =
    trigger.agent?.organizationId
    ?? trigger.targetChannel?.organizationId
    ?? trigger.workflowInstallation?.organizationId
  if (!organizationId) return null

  const config = trigger.config
  const revision = config && typeof config === 'object' && !Array.isArray(config)
    ? config['visibilityRevision'] : null

  const settings = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const authorizer = HumanAuthorizationOriginSchema.safeParse(settings['authorizerOrigin'] ?? settings['launchOrigin']).data
  const owner = settings['installedByUserId']
  const workflow = trigger.workflowInstallation
  const workflowAuthor = workflow && typeof settings['authorUserId'] === 'string' ? settings['authorUserId'] : null
  const channel = workflow?.channel ?? trigger.targetChannel
  return {
    teamId: workflow?.teamId ?? trigger.agent?.teamId
      ?? (channel ? channelRoomTeamId(channel) : null)
      ?? (workflow?.projectId ? await projectOwningTeamId(prisma, workflow.projectId) : null),
    authorizer,
    workflow: !!workflow,
    configuredBy: authorizer?.userId ?? workflowAuthor
      ?? (typeof owner === 'string' ? owner : workflow?.createdByActorType === 'user' ? workflow.createdByActorId : null),
    agentOwnerUserId: trigger.agent?.ownerUserId ?? null,
    agentVisibility: trigger.agent?.visibility ?? null,
    internalEvent: trigger.eventName && trigger.scopeRef
      ? { eventName: trigger.eventName, scopeRef: trigger.scopeRef }
      : null,
    name: trigger.name ?? 'Scheduled task',
    organizationId,
    triggerOwnerUserId: privateTriggerOwnerOf(trigger),
    triggerVisibility: triggerVisibilityOf(trigger),
    healthRevision: trigger.healthRevision,
    status: trigger.status,
    visibilityRevision: typeof revision === 'string' || typeof revision === 'number' ? String(revision) : null,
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
): Promise<string[]> => {
  const organization = await prisma.organization.findUnique({ where: { id: context.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return []
  if (context.triggerVisibility === 'private' || context.agentVisibility === 'private') {
    const ownerUserId = context.triggerVisibility === 'private'
      ? context.triggerOwnerUserId : context.agentOwnerUserId
    if (!ownerUserId) return []
    if (context.agentVisibility === 'private' && ownerUserId !== context.agentOwnerUserId) return []
    if (organization.externalOrgId) return [ownerUserId]
    const owner = await prisma.organizationMember.findFirst({
      where: {
        deactivatedAt: null,
        organizationId: context.organizationId,
        userId: ownerUserId,
      },
      select: { userId: true },
    })
    return owner ? [owner.userId] : []
  }
  if (organization.externalOrgId) return pushEndpointCandidateIds(prisma, context.organizationId)

  const members = await prisma.organizationMember.findMany({
    where: {
      organizationId: context.organizationId,
      deactivatedAt: null,
      role: { in: ['owner', 'admin'] },
    },
    select: { userId: true },
  })
  return [...new Set(members.map((member) => member.userId))]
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
): Promise<Recipients> => {
  const hook = context.internalEvent ? installHooksFor(context.internalEvent.eventName).healthRecipients : undefined
  if (hook && context.internalEvent && context.triggerVisibility === 'team' && context.agentVisibility !== 'private') {
    // The dispatcher is handed the worker's own client; the narrowed type is
    // what the push delivery needs of it, not all it is.
    return hook(prisma as unknown as PrismaClient, {
      id: triggerId, organizationId: context.organizationId, scopeRef: context.internalEvent.scopeRef,
    })
  }
  return { userIds: await resolveRecipientUserIds(prisma, context), commsEndpointId: null, path: TRIGGERS_PATH }
}

async function resolveCircuitRecipient(
  deps: TriggerHealthDispatchDeps, triggerId: string, context: TriggerContext,
): Promise<Recipients> {
  const { prisma } = deps
  const path = `/admin/automations/triggers/${triggerId}`
  const empty = { userIds: [], commsEndpointId: null, path }
  const teamId = context.teamId
  if (!teamId) return empty
  const personal = context.triggerVisibility === 'private' || context.agentVisibility === 'private'
  const owner = context.triggerVisibility === 'private' ? context.triggerOwnerUserId : context.agentOwnerUserId
  if (personal && (!owner || (context.agentVisibility === 'private' && owner !== context.agentOwnerUserId))) return empty
  const organization = await prisma.organization.findUnique({ where: { id: context.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return empty
  if (organization.externalOrgId) {
    if (context.workflow) {
      const userId = await resolveWorkflowCircuitRecipient(deps, context, teamId, organization.externalOrgId)
      return { ...empty, userIds: userId ? [userId] : [] }
    }
    const origin = context.authorizer
    if (!origin?.uoaIdentity?.assuranceCredentialId || origin.uoaIdentity.organizationId !== organization.externalOrgId
      || origin.organizationId !== context.organizationId || origin.teamId !== teamId
      || (personal && origin.userId !== owner)) return empty
    if (!deps.humanAuthorityAdmission) throw new HumanAuthorityDeferredError('unavailable')
    const decision = await deps.humanAuthorityAdmission({ organizationId: origin.organizationId, teamId,
      userId: origin.userId, uoaIdentity: origin.uoaIdentity })
    if (decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || !decision.entitlements.teamIds.includes(teamId)
      || (!personal && !isAdminRole(decision.entitlements.organizationRole))) return empty
    if (!decision.recheckBy || decision.recheckBy.getTime() <= Date.now()) throw new HumanAuthorityDeferredError('unavailable')
    return { ...empty, userIds: [origin.userId] }
  }
  // The bell does not require a push subscription. An author who has lost
  // their team cannot receive it. The fallback is an active admin in that team.
  const members = await prisma.organizationMember.findMany({
    where: {
      organizationId: context.organizationId, deactivatedAt: null, user: { uoaSub: null },
      ...(personal ? { userId: owner! } : { role: { in: ['owner', 'admin'] } }),
    },
    select: { userId: true },
  })
  const eligible = await prisma.teamMember.findMany({ where: {
    teamId, userId: { in: members.map(member => member.userId) },
  }, select: { userId: true }, orderBy: { userId: 'asc' } })
  const responsible = eligible.find(member => member.userId === context.configuredBy) ?? eligible[0]
  return { userIds: responsible ? [responsible.userId] : [], commsEndpointId: null, path }
}

async function resolveWorkflowCircuitRecipient(deps: TriggerHealthDispatchDeps,
  context: TriggerContext, teamId: string, externalOrgId: string) {
  const team = await deps.prisma.team.findFirst({ where: { id: teamId, externalOrgId,
    systemManaged: false, project: { organizationId: context.organizationId } }, select: { externalTeamId: true } })
  if (!team?.externalTeamId) return null
  const installer = context.configuredBy && await deps.prisma.user.findUnique({ where: { id: context.configuredBy },
    select: { uoaSub: true } })
  const where = { organizationId: externalOrgId, teamId: team.externalTeamId, kind: 'session',
    revokedAt: null, expiresAt: { gt: new Date() } }
  const select = { id: true, subject: true, tokenVersion: true } as const
  const newest = await deps.prisma.uoaAssuranceCredential.findMany({ where, select,
    distinct: ['subject'], orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 32 })
  const original = installer && installer.uoaSub && await deps.prisma.uoaAssuranceCredential.findFirst({
    where: { ...where, subject: installer.uoaSub }, select, orderBy: { createdAt: 'desc' },
  })
  const candidates = original ? [original, ...newest.filter(row => row.subject !== original.subject)] : newest
  if (candidates.length && !deps.humanAuthorityAdmission) throw new HumanAuthorityDeferredError('unavailable')
  for (const proof of candidates) {
    const user = await deps.prisma.user.findUnique({ where: { uoaSub: proof.subject }, select: { id: true } })
    if (!user) continue
    const decision = await deps.humanAuthorityAdmission!({
      organizationId: context.organizationId, teamId, userId: user.id,
      uoaIdentity: { subject: proof.subject, organizationId: externalOrgId, teamId: team.externalTeamId,
        tokenVersion: proof.tokenVersion, assuranceCredentialId: proof.id } })
    if (decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || !decision.entitlements.teamIds.includes(teamId)
      || !isAdminRole(decision.entitlements.organizationRole)) continue
    if (!decision.recheckBy || decision.recheckBy.getTime() <= Date.now()) throw new HumanAuthorityDeferredError('unavailable')
    return user.id
  }
  return null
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
  if (!context || context.visibilityRevision !== (payload.visibilityRevision ?? null)) return summary
  // A circuit job records a committed pause. Resuming while the worker is
  // unavailable must not drop that event, but a visibility change revokes it.
  if (payload.scheduledFailure) {
    if (context.healthRevision < payload.healthRevision) return summary
  } else if (context.status !== payload.status || context.healthRevision !== payload.healthRevision) return summary

  // The durable half, written first and independently of push. A push can be
  // missed, silenced, or never registered; the bell is what guarantees the
  // failure is visible at all. `event_key` carries the health revision and
  // `user_alerts` is unique on (user_id, event_key), so a redelivered job or a
  // repeat failure in the same state cannot produce a second row.
  const eventKey = `trigger-health:${payload.triggerId}:${payload.healthRevision}`
  // Use a deterministic UUIDv8 so the occurrence remains unique if a retry
  // finds a different eligible person.
  const circuitAlertId = createHash('sha256').update(eventKey).digest('hex').slice(0, 32)
    .replace(/^(........)(....).(...).(...)(............)$/u, '$1-$2-8$3-a$4-$5')
  if (payload.scheduledFailure && await deps.prisma.userAlert.findUnique({
    where: { id: circuitAlertId }, select: { id: true }
  })) {
    return summary
  }
  const defer = () => new QueueRetryAfterError('Waiting for a workflow trigger alert recipient.', 5 * 60_000)
  const recipients = payload.scheduledFailure
    ? await resolveCircuitRecipient(deps, payload.triggerId, context).catch(error => {
      if (context.workflow && error instanceof HumanAuthorityDeferredError) throw defer()
      throw error
    })
    : await resolveRecipients(deps.prisma, payload.triggerId, context)
  const recipientIds = [...new Set(recipients.userIds)]
  if (!recipientIds.length) {
    if (payload.scheduledFailure && context.workflow) throw defer()
    return summary
  }
  await deps.prisma.userAlert.createMany({
    data: recipientIds.map((userId) => ({
      eventKey,
      kind: 'trigger_health' as const,
      ...(payload.scheduledFailure ? {
        id: circuitAlertId, metadata: { scheduledFailure: payload.scheduledFailure }
      } : {}),
      organizationId: context.organizationId,
      triggerId: payload.triggerId,
      ...(recipients.commsEndpointId ? { commsEndpointId: recipients.commsEndpointId } : {}),
      userId,
    })),
    skipDuplicates: true,
  })

  if (payload.scheduledFailure) return summary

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
    humanAuthorityAdmission: deps.humanAuthorityAdmission,
    personDisplays: deps.personDisplays,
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
    authorityTarget: recipients.commsEndpointId ? { kind: 'comms', endpointId: recipients.commsEndpointId }
      : { kind: 'trigger', triggerId: payload.triggerId, healthRevision: payload.healthRevision,
        visibilityRevision: context.visibilityRevision },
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
