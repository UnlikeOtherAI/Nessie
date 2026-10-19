import { Prisma, type PrismaClient } from '@prisma/client'
import { CLIENTS_ATTENTION_PAUSE_REASONS } from '@nessie/db'
import type { PushPayload, WebPushCredentials } from '@nessie/push'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { CommsAttentionAlertJobPayload, UiLanguage } from '@nessie/schemas'
import { websiteChatCrmIdentityAlertKey } from '@nessie/team-admin'

import { formatPushCopy, type PushCopyKey } from './push-notification-copy.js'
import { shouldSuppressPushForPreferences } from './push-preferences.js'
import { defaultPushRetryDelayMs } from './push-retry.js'
import {
  deliverToRecipients,
  loadPushCredentials,
  type PushDispatchSummary,
  type PushSenders,
} from './push-delivery-core.js'

/*
 * A Clients channel that stops working — a channel that needs reconnecting, a
 * website chat whose visitors stopped reaching the CRM — or a conversation an
 * agent cannot finish, owns the way a person finds out (docs/standards/capability-health-alerts.md;
 * docs/plans/2026-09-28-comms/meta-channel-agents.md §7). Whoever claimed the
 * transition queued one `comms.attention.alert` job for it; this writes one
 * `clients_attention` bell row per recipient, keyed by the transition, and
 * rings their devices with a generic line whose cause stays behind the link.
 *
 * The job re-reads the cause when it runs and writes nothing once it has
 * passed. The bell re-checks the same facts on every read
 * (`visibleUserAlertWhere`), so a row written just before a repair stops
 * surfacing on its own.
 */

type Reason = CommsAttentionAlertJobPayload['reason']
type ChannelPayload = Extract<CommsAttentionAlertJobPayload, { reason: 'channel_needs_reconnecting' }>
type CrmIdentityPayload = Extract<CommsAttentionAlertJobPayload, { reason: 'crm_identity_lost' }>
type ConversationPayload = Exclude<CommsAttentionAlertJobPayload, ChannelPayload | CrmIdentityPayload>

/** What one alert is about, as it stands when the job runs. */
export type CommsAttentionCause = {
  reason: Reason
  organizationId: string
  endpointId: string
  /** Null for a channel alert. */
  conversationId: string | null
  /** The agent that handed over or was paused; null for a channel alert. */
  agentId: string | null
  eventKey: string
  /** Where a press opens: the place the cause is fixed. */
  path: string
  recipientUserIds: string[]
}

/**
 * Holders of a grant on the channel who are still active members of its
 * organisation; with `administrators`, only its owners and admins among them.
 */
const liveGrantHolders = async (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; role?: 'manager'; userId?: string; administrators?: true },
): Promise<string[]> => {
  const grants = await prisma.commsEndpointGrant.findMany({
    where: {
      endpointId: input.endpointId,
      ...(input.role ? { role: input.role } : {}),
      ...(input.userId ? { userId: input.userId } : {}),
    },
    select: { userId: true },
  })
  if (grants.length === 0) return []
  const members = await prisma.organizationMember.findMany({
    where: {
      organizationId: input.organizationId,
      deactivatedAt: null,
      userId: { in: grants.map((grant) => grant.userId) },
      ...(input.administrators ? { role: { in: ['owner', 'admin'] } } : {}),
    },
    select: { userId: true },
  })
  return [...new Set(members.map((member) => member.userId))].sort()
}

/**
 * A conversation's alert goes to the person watching the channel, while they
 * still may: the monitor, when they hold a grant on it and are an active
 * member. Otherwise to every manager, so it never goes to nobody.
 */
const monitorElseManagers = async (
  prisma: PrismaClient,
  organizationId: string,
  endpoint: { id: string; monitorUserId: string | null },
): Promise<string[]> => {
  if (endpoint.monitorUserId) {
    const monitor = await liveGrantHolders(prisma, {
      organizationId, endpointId: endpoint.id, userId: endpoint.monitorUserId,
    })
    if (monitor.length > 0) return monitor
  }
  return liveGrantHolders(prisma, { organizationId, endpointId: endpoint.id, role: 'manager' })
}

const channelCause = async (
  prisma: PrismaClient,
  payload: ChannelPayload,
): Promise<CommsAttentionCause | null> => {
  const endpoint = await prisma.commsEndpoint.findUnique({
    where: { id: payload.endpointId },
    select: { organizationId: true, status: true, syncHealthCode: true, healthRevision: true },
  })
  // Gone, disconnected, reconnected, or already on a later transition that
  // queued its own job: the cause this job was queued for no longer stands.
  if (!endpoint || endpoint.status === 'disconnected'
    || endpoint.syncHealthCode !== 'provider_needs_reauthorization'
    || endpoint.healthRevision !== payload.healthRevision) return null
  return {
    reason: payload.reason,
    organizationId: endpoint.organizationId,
    endpointId: payload.endpointId,
    conversationId: null,
    agentId: null,
    eventKey: `clients-attention:endpoint:${payload.endpointId}:${payload.healthRevision}`,
    path: `/comms/accounts/${payload.endpointId}`,
    recipientUserIds: await liveGrantHolders(prisma, {
      organizationId: endpoint.organizationId, endpointId: payload.endpointId, role: 'manager',
    }),
  }
}

/**
 * A website chat whose CRM identity can no longer act for the team: told while
 * the problem the job was queued for still stands, to the people who can take
 * the CRM identity over on the widget's page — its managers who are the
 * organisation's owners or admins, as that page and its route require. This
 * build reads the cause and nothing queues it yet: its first writer ships a
 * release later, so no worker that refuses the reason is still running then.
 */
const crmIdentityCause = async (
  prisma: PrismaClient,
  payload: CrmIdentityPayload,
): Promise<CommsAttentionCause | null> => {
  const widget = await prisma.commsWebsiteChatWidget.findUnique({
    where: { endpointId: payload.endpointId },
    select: {
      organizationId: true, crmIdentityProblem: true, crmIdentityHealthRevision: true,
      endpoint: { select: { status: true } },
    },
  })
  // Gone, removed, taken over, or already on a later transition that queued its own job.
  if (!widget || widget.endpoint.status === 'disconnected' || !widget.crmIdentityProblem
    || widget.crmIdentityHealthRevision !== payload.healthRevision) return null
  return {
    reason: payload.reason,
    organizationId: widget.organizationId,
    endpointId: payload.endpointId,
    conversationId: null,
    agentId: null,
    eventKey: websiteChatCrmIdentityAlertKey(payload.endpointId, payload.healthRevision),
    path: `/comms/accounts/${payload.endpointId}`,
    recipientUserIds: await liveGrantHolders(prisma, {
      organizationId: widget.organizationId, endpointId: payload.endpointId, role: 'manager', administrators: true,
    }),
  }
}

const conversationCause = async (
  prisma: PrismaClient,
  payload: ConversationPayload,
): Promise<CommsAttentionCause | null> => {
  const conversation = await prisma.commsConversation.findUnique({
    where: { id: payload.conversationId },
    select: {
      organizationId: true,
      assignedUserId: true,
      automationPausedAt: true,
      automationPausedReason: true,
      // A conversation's channel is its first linked stream's — the rule its
      // Inbox summary uses.
      streams: {
        orderBy: { streamId: 'asc' },
        take: 1,
        select: { stream: { select: { endpoint: { select: { id: true, status: true, monitorUserId: true } } } } },
      },
    },
  })
  const endpoint = conversation?.streams[0]?.stream.endpoint
  if (!conversation || !endpoint || endpoint.status === 'disconnected') return null
  // Somebody took it over or resumed automatic replies, or it was paused
  // again for another reason that queued its own job: nothing to tell.
  const pauses: readonly string[] = CLIENTS_ATTENTION_PAUSE_REASONS[payload.reason]
  if (!conversation.automationPausedAt || conversation.assignedUserId !== null
    || !pauses.includes(conversation.automationPausedReason ?? '')) return null
  const agent = payload.agentId
    ? await prisma.agent.findFirst({
      where: { id: payload.agentId, organizationId: conversation.organizationId },
      select: { id: true },
    })
    : null
  return {
    reason: payload.reason,
    organizationId: conversation.organizationId,
    endpointId: endpoint.id,
    conversationId: payload.conversationId,
    agentId: agent?.id ?? null,
    eventKey: `clients-attention:conversation:${payload.conversationId}:${payload.revision}`,
    path: `/comms/conversations/${payload.conversationId}`,
    recipientUserIds: await monitorElseManagers(prisma, conversation.organizationId, endpoint),
  }
}

/** The cause as it stands now, or null when it is gone or has passed. */
export const resolveCommsAttentionCause = (
  prisma: PrismaClient,
  payload: CommsAttentionAlertJobPayload,
): Promise<CommsAttentionCause | null> => {
  if (payload.reason === 'channel_needs_reconnecting') return channelCause(prisma, payload)
  if (payload.reason === 'crm_identity_lost') return crmIdentityCause(prisma, payload)
  return conversationCause(prisma, payload)
}

/**
 * One bell row per recipient per transition. The event key carries the
 * transition's revision and `(user_id, event_key)` is unique, so a retried job
 * writes nothing. Returns null when there is nothing to tell anyone about.
 */
export const writeCommsAttentionAlerts = async (
  prisma: PrismaClient,
  payload: CommsAttentionAlertJobPayload,
): Promise<{ cause: CommsAttentionCause; written: number } | null> => {
  const cause = await resolveCommsAttentionCause(prisma, payload)
  if (!cause) return null
  if (cause.recipientUserIds.length === 0) return { cause, written: 0 }
  try {
    const result = await prisma.userAlert.createMany({
      data: cause.recipientUserIds.map((userId) => ({
        organizationId: cause.organizationId,
        userId,
        kind: 'clients_attention' as const,
        commsEndpointId: cause.endpointId,
        commsConversationId: cause.conversationId,
        actorAgentId: cause.agentId,
        eventKey: cause.eventKey,
        metadata: { reason: cause.reason },
      })),
      skipDuplicates: true,
    })
    return { cause, written: result.count }
  } catch (error) {
    // The channel, the conversation, the agent or a recipient was deleted
    // between the read above and this write: nobody is left to tell.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') return null
    throw error
  }
}

const PUSH_TITLES: Readonly<Record<Reason, PushCopyKey>> = {
  channel_needs_reconnecting: 'clientsReconnectTitle',
  agent_needs_help: 'clientsHelpTitle',
  auto_replies_paused: 'clientsPausedTitle',
  crm_identity_lost: 'clientsCrmIdentityTitle',
}

/**
 * Generic by design, as every health alert's push is: it names no channel,
 * customer or agent and carries none of an agent's words, because it reaches
 * a lock screen. The cause is behind the link; the data names no alert kind.
 */
export const buildCommsAttentionPush = (
  cause: Pick<CommsAttentionCause, 'reason' | 'path' | 'endpointId' | 'conversationId'>,
  locale: UiLanguage = 'en-GB',
): PushPayload => ({
  title: formatPushCopy(locale, PUSH_TITLES[cause.reason]),
  body: formatPushCopy(locale, 'clientsAttentionBody'),
  data: { url: cause.path },
  collapseId: cause.conversationId
    ? `clients-attention:conversation:${cause.conversationId}`
    : `clients-attention:endpoint:${cause.endpointId}`,
})

export type CommsAttentionAlertDeps = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  webPush?: WebPushCredentials
  senders?: PushSenders
  now?: () => Date
  retryDelayMs?: (completedAttempt: number) => number
}

/**
 * The `comms.attention.alert` job: the bell rows first, independently of push
 * — a push can be missed, silenced or never registered — then one push per
 * recipient, claimed per device under the event key so a retried job rings
 * nothing twice.
 */
export const handleCommsAttentionAlert = async (
  deps: CommsAttentionAlertDeps,
  payload: CommsAttentionAlertJobPayload,
): Promise<PushDispatchSummary> => {
  const summary: PushDispatchSummary = { sent: 0, failed: 0, pruned: 0 }
  const written = await writeCommsAttentionAlerts(deps.prisma, payload)
  if (!written || written.cause.recipientUserIds.length === 0) return summary
  const { cause } = written

  const { apnsCreds, fcmCreds } = await loadPushCredentials(deps)
  if (!apnsCreds && !fcmCreds && !deps.webPush) return summary
  const users = await deps.prisma.user.findMany({
    where: { id: { in: cause.recipientUserIds } },
    select: { id: true, preferences: true },
  })
  const now = deps.now?.() ?? new Date()
  const pushableIds = users
    .filter((user) => !shouldSuppressPushForPreferences(user.preferences, now, 'clientsAttention'))
    .map((user) => user.id)
  if (pushableIds.length === 0) return summary

  return deliverToRecipients({
    prisma: deps.prisma,
    apnsCreds,
    fcmCreds,
    ...(deps.webPush ? { webPush: deps.webPush } : {}),
    ...(deps.senders ? { senders: deps.senders } : {}),
    retryDelayMs: deps.retryDelayMs ?? defaultPushRetryDelayMs,
    payload: buildCommsAttentionPush(cause),
    payloadForLocale: (locale) => buildCommsAttentionPush(cause, locale),
    recipientIds: pushableIds,
    organizationId: cause.organizationId,
    deepLinkUrl: cause.path,
    messageId: null,
    // The transition is the notification, exactly as the bell row's key says.
    notificationKey: `push:${cause.eventKey}`,
    // No push surface names a Clients page, so there is no "already looking
    // at it" to compare against; the surface below is never read.
    bypassSurfaceSuppression: true,
    surface: { kind: 'ops_usage' },
    now: deps.now ?? (() => new Date()),
  })
}
