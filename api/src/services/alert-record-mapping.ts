import type { Prisma, PrismaClient, UserAlertKind } from '@prisma/client'
import {
  AgentStoreAlertReasonSchema, CalendarShiftAlertMetadataSchema, ScheduledTriggerFailureSchema,
  ClientsAttentionSummarySchema,
  ConnectionHealthAlertMetadataSchema, ExecutorFolderSyncAlertSummarySchema, ExecutorSessionAlertMetadataSchema,
  FinanceComplianceAlertSummarySchema, MailDeliveryAlertMetadataSchema, SmsApplicationDecisionSummarySchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { BillingAttentionKindSchema, TeamInvitationAlertMetadataSchema, type UserAlertRecord } from '../contracts/alerts.js'
import { withBudgetScopeNames } from './budget-scope-names.js'

// User alerts (#246): org-scoped, per-user reads of the durable UserAlert
// store. Every query is pinned to BOTH the caller's organization and the
// caller's user id — alerts are private to their recipient.

export const alertInclude = {
  task: { select: { projectId: true } },
  message: { select: { id: true, rootMessageId: true, agentId: true, agent: { select: { name: true } } } },
  channel: { select: { label: true } },
  actorUser: { select: { displayName: true, uoaSub: true } },
  actorAgent: { select: { name: true } },
  automaticMembershipRule: { select: { team: { select: { name: true,externalTeamId:true } } } },
  budgetAlert: {
    select: { kind: true, percentUsed: true, period: true, scopeId: true, scopeType: true },
  },
  commsEndpoint: { select: { provider: true, label: true } },
  // The customer's name is the conversation's first linked stream's — the
  // rule its Inbox summary uses. One query per page, like every relation here.
  commsConversation: {
    select: {
      streams: {
        orderBy: { streamId: 'asc' },
        take: 1,
        select: { stream: { select: { customerDisplayName: true } } },
      },
    },
  },
  productTeamEnablement: { select: { team: { select: { name: true } } } },
  agentListingVersion: { select: { id: true, number: true, listing: { select: { name: true, slug: true } } } },
  executorHostSession: { select: { title: true, executor: { select: { label: true } } } },
  supervisorConcern: { select: { id: true, memberUserId: true, threadId: true, kind: true, reason: true } },
  safeguardingCase: { select: { id: true } },
} satisfies Prisma.UserAlertInclude

export const alertIncludeForKinds = (kinds: readonly UserAlertKind[]): Prisma.UserAlertInclude => {
  const present = new Set<UserAlertKind>(kinds)
  return {
    message: alertInclude.message,
    channel: alertInclude.channel,
    actorUser: alertInclude.actorUser,
    actorAgent: alertInclude.actorAgent,
    ...(present.has('task_assigned') ? { task: alertInclude.task } : {}),
    ...(present.has('automatic_membership_health')
      ? { automaticMembershipRule: alertInclude.automaticMembershipRule } : {}),
    ...(present.has('budget_alert') ? { budgetAlert: alertInclude.budgetAlert } : {}),
    ...(present.has('clients_attention')
      ? { commsEndpoint: alertInclude.commsEndpoint, commsConversation: alertInclude.commsConversation } : {}),
    ...(present.has('deep_crm_tools_changed') || present.has('deep_crm_sync_health')
      ? { productTeamEnablement: alertInclude.productTeamEnablement } : {}),
    ...(present.has('agent_store') ? { agentListingVersion: alertInclude.agentListingVersion } : {}),
    ...(present.has('executor_session') ? { executorHostSession: alertInclude.executorHostSession } : {}),
    ...(present.has('supervisor_concern') ? { supervisorConcern: alertInclude.supervisorConcern } : {}),
    ...(present.has('safeguarding_case') ? { safeguardingCase: alertInclude.safeguardingCase } : {}),
  }
}

export type AlertWithRelations = Omit<
  Prisma.UserAlertGetPayload<{ include: typeof alertInclude }>,
  | 'task'
  | 'automaticMembershipRule'
  | 'budgetAlert'
  | 'commsEndpoint'
  | 'commsConversation'
  | 'productTeamEnablement'
  | 'agentListingVersion'
  | 'executorHostSession'
  | 'supervisorConcern'
  | 'safeguardingCase'
> & Partial<Pick<
  Prisma.UserAlertGetPayload<{ include: typeof alertInclude }>,
  | 'task'
  | 'automaticMembershipRule'
  | 'budgetAlert'
  | 'commsEndpoint'
  | 'commsConversation'
  | 'productTeamEnablement'
  | 'agentListingVersion'
  | 'executorHostSession'
  | 'supervisorConcern'
  | 'safeguardingCase'
>>

export const alertProjectId = (alert: Pick<AlertWithRelations, 'kind' | 'projectId' | 'task'>) =>
  alert.kind === 'task_assigned' ? alert.task?.projectId ?? null : alert.projectId ?? null

const invitationReferences = TeamInvitationAlertMetadataSchema.omit({
  teamName: true, orgName: true, invitedBy: true,
}).strip()

const alertMetadata = (
  alert: AlertWithRelations,
): UserAlertRecord['metadata'] => {
  if (alert.kind !== 'team_invitation') return null
  const parsed = TeamInvitationAlertMetadataSchema.safeParse(alert.metadata)
  if (parsed.success) return parsed.data
  const references = invitationReferences.safeParse(alert.metadata)
  return references.success
    ? { ...references.data, teamName: null, orgName: null, invitedBy: null }
    : null
}

const billingAttentionKind = (alert: AlertWithRelations): UserAlertRecord['billingAttention'] => {
  if (alert.kind !== 'billing_attention' || !alert.metadata || typeof alert.metadata !== 'object') return null
  const parsed = BillingAttentionKindSchema.safeParse((alert.metadata as { kind?: unknown }).kind)
  return parsed.success ? parsed.data : null
}

type BudgetScopeNames = Map<string, string | null>

const budgetScopeKey = (scope: { scopeType: string; scopeId: string }): string =>
  `${scope.scopeType}:${scope.scopeId}`

// What a budget_alert row says, read from the marker it points at. The marker's
// kind is a plain column; anything but the two kinds the writer uses reads as
// no summary rather than a guess.
const budgetAlertSummary = (
  alert: AlertWithRelations,
  names: BudgetScopeNames,
): UserAlertRecord['budgetAlert'] => {
  const marker = alert.budgetAlert
  if (alert.kind !== 'budget_alert' || !marker) return null
  if (marker.kind !== 'threshold' && marker.kind !== 'blocked') return null
  return {
    kind: marker.kind,
    percentUsed: marker.percentUsed,
    period: marker.period,
    scopeName: names.get(budgetScopeKey(marker)) ?? null,
    scopeType: marker.scopeType,
  }
}

const executorSessionSummary = (alert: AlertWithRelations): UserAlertRecord['executorSession'] => {
  const metadata = ExecutorSessionAlertMetadataSchema.safeParse(alert.metadata)
  if (!metadata.success || !alert.executorSessionId) return null
  return {
    reason: metadata.data.reason, pendingKind: metadata.data.pendingKind, sessionId: alert.executorSessionId,
    title: alert.executorHostSession?.title ?? null, executorLabel: alert.executorHostSession?.executor.label ?? null,
  }
}

const ClientsAttentionMetadataSchema = z.object({
  reason: ClientsAttentionSummarySchema.shape.reason,
})

// What a clients_attention row says, read when the bell is, so a renamed
// channel or customer reads by its current name. The reason is the row's own;
// metadata that does not name one reads as no summary rather than a guess,
// and the bell shows its generic line.
const clientsAttentionSummary = (alert: AlertWithRelations): UserAlertRecord['clientsAttention'] => {
  const parsed = ClientsAttentionMetadataSchema.safeParse(alert.metadata)
  const endpoint = alert.commsEndpoint
  if (!parsed.success || !endpoint) return null
  const { reason } = parsed.data
  if (reason === 'channel_needs_reconnecting' || reason === 'service_paused' || reason === 'website_chat_busy') {
    return { reason, provider: endpoint.provider, channelLabel: endpoint.label, customerLabel: null, agentName: null }
  }
  return {
    reason,
    provider: endpoint.provider,
    channelLabel: endpoint.label,
    customerLabel: alert.commsConversation?.streams[0]?.stream.customerDisplayName ?? null,
    agentName: alert.actorAgent?.name ?? null,
  }
}

const AgentStoreAlertMetadataSchema = z.object({ reason: AgentStoreAlertReasonSchema })

// What an agent_store row says: why it was written, read from its own
// metadata, and which listing by its current name and address, read from the
// version it points at. A reviewer is never named.
const agentStoreSummary = (alert: AlertWithRelations): UserAlertRecord['agentStore'] => {
  const parsed = AgentStoreAlertMetadataSchema.safeParse(alert.metadata)
  const version = alert.agentListingVersion
  if (!parsed.success || !version) return null
  return {
    listingName: version.listing.name,
    reason: parsed.data.reason,
    slug: version.listing.slug,
    versionId: version.id,
    versionNumber: version.number,
  }
}

const calendarShiftSummary = (alert: AlertWithRelations): UserAlertRecord['calendarShift'] => {
  const parsed = CalendarShiftAlertMetadataSchema.safeParse(alert.metadata)
  if (!parsed.success) return null
  const { reason, count, title, start, end, allDay, where, note } = parsed.data
  return {
    reason, count, title, start, end, allDay, eventId: alert.nessieCalendarEventId,
    ...(where === undefined ? {} : { where }), ...(note === undefined ? {} : { note }),
  }
}

/** The names of the budgets a page of alerts reports, read once per page. */
export const budgetScopeNamesFor = async (
  prisma: PrismaClient,
  organizationId: string,
  alerts: readonly AlertWithRelations[],
): Promise<BudgetScopeNames> => {
  const scopes = alerts.flatMap((alert) => (alert.budgetAlert ? [alert.budgetAlert] : []))
  if (scopes.length === 0) return new Map()
  const named = await withBudgetScopeNames(prisma, organizationId, scopes)
  return new Map(named.map((scope) => [budgetScopeKey(scope), scope.scopeName]))
}

export const mapAlertRecord = (
  alert: AlertWithRelations,
  budgetScopeNames: BudgetScopeNames,
  personNames?: ReadonlyMap<string, string | null>,
): UserAlertRecord => ({
  id: alert.id,
  kind: alert.kind,
  messageId: alert.messageId,
  rootMessageId: alert.message ? alert.message.rootMessageId ?? alert.message.id : null,
  threadId: alert.threadId,
  channelId: alert.channelId,
  channelLabel: alert.channel?.label ?? null,
  projectId: alertProjectId(alert),
  taskId: alert.taskId ?? null,
  taskSetId: alert.taskSetId ?? null,
  knowledgePageId: alert.knowledgePageId ?? null,
  triggerId: alert.triggerId ?? null,
  // Named only where the line names it; the other trigger kind stays generic.
  ...(alert.kind === 'trigger_health' ? {
    scheduledTriggerFailure: ScheduledTriggerFailureSchema.safeParse(
      alert.metadata && typeof alert.metadata === 'object' && !Array.isArray(alert.metadata)
        ? alert.metadata['scheduledFailure'] : null,
    ).data,
  } : {}),
  automaticMembershipRuleId: alert.automaticMembershipRuleId ?? null,
  automaticMembershipRuleTeamName: alert.automaticMembershipRule?.team.externalTeamId === null
    ? alert.automaticMembershipRule.team.name : null,
  boardSourceId: alert.boardSourceId ?? null,
  workflowRunId: alert.workflowRunId ?? null,
  callId: alert.callId ?? null,
  localInferenceHostId: alert.localInferenceHostId ?? null,
  localInferenceBindingId: alert.localInferenceBindingId ?? null,
  ...(alert.kind === 'budget_alert' ? { budgetAlert: budgetAlertSummary(alert, budgetScopeNames) } : {}),
  ...(alert.kind === 'clients_attention'
    ? {
        commsEndpointId: alert.commsEndpointId,
        commsConversationId: alert.commsConversationId,
        clientsAttention: clientsAttentionSummary(alert),
      }
    : {}),
  // The team a DeepCRM alert is about, by the name it has now.
  ...(alert.kind === 'deep_crm_tools_changed' || alert.kind === 'deep_crm_sync_health'
    ? { deepCrmTeamName: alert.productTeamEnablement?.team.name ?? null }
    : {}),
  ...(alert.kind === 'billing_attention' || alert.kind === 'billing_funding_request'
    ? { billingTeamId: alert.billingTeamId, billingAttention: billingAttentionKind(alert) }
    : {}),
  ...(alert.kind === 'agent_store' ? { agentStore: agentStoreSummary(alert) } : {}),
  // Which application, country and decision, as written when the decision was recorded.
  ...(alert.kind === 'sms_application_decision'
    ? { smsApplicationDecision: SmsApplicationDecisionSummarySchema.safeParse(alert.metadata).data ?? null }
    : {}),
  // The computer whose Sync tab the row opens, and what happened there.
  ...(alert.kind === 'executor_folder_sync'
    ? {
        executorId: alert.executorId ?? null,
        executorFolderSync: ExecutorFolderSyncAlertSummarySchema.safeParse(alert.metadata).data ?? null,
      }
    : {}),
  // Which session on which computer, by the names they have now, and why.
  ...(alert.kind === 'executor_session'
    ? { executorId: alert.executorId ?? null, executorSession: executorSessionSummary(alert) }
    : {}),
  // Whose conversation, which one, what kind and why, as the judgement wrote it.
  ...(alert.kind === 'supervisor_concern'
    ? { supervisorConcern: alert.supervisorConcern ? {
        concernId: alert.supervisorConcern.id,
        memberUserId: alert.supervisorConcern.memberUserId,
        threadId: alert.supervisorConcern.threadId,
        kind: alert.supervisorConcern.kind,
        reason: alert.supervisorConcern.reason,
      } : null }
    : {}),
  // Only which case: no team, member or reason reaches the bell.
  ...(alert.kind === 'safeguarding_case'
    ? { safeguardingCase: alert.safeguardingCase ? { caseId: alert.safeguardingCase.id } : null }
    : {}),
  // Which of the person's own accounts stopped working and why, for its owner alone.
  ...(alert.kind === 'connection_health'
    ? { connectionHealth: ConnectionHealthAlertMetadataSchema.safeParse(alert.metadata).data ?? null }
    : {}),
  // Which shift, when and where, as it was when the row was written.
  ...(alert.kind === 'calendar_shift' ? { calendarShift: calendarShiftSummary(alert) } : {}),
  // Which email came back or stayed, and why, for its sender alone.
  ...(alert.kind === 'mail_delivery'
    ? {
        commsConversationId: alert.commsConversationId,
        mailDelivery: MailDeliveryAlertMetadataSchema.safeParse(alert.metadata).data ?? null,
      }
    : {}),
  // Finance compliance deadline reminders (written as `task_due` with no client task).
  ...(alert.kind === 'task_due' && !alert.taskId
    ? { financeCompliance: FinanceComplianceAlertSummarySchema.safeParse(alert.metadata).data ?? null }
    : {}),
  metadata: alertMetadata(alert),
  actorUserId: alert.actorUserId,
  actorAgentId: alert.actorAgentId ?? alert.message?.agentId ?? null,
  actorDisplayName: (personNames
    ? personNames.get(alert.actorUserId ?? '')
    : alert.actorUser?.uoaSub ? null : alert.actorUser?.displayName)
    ?? alert.actorAgent?.name ?? alert.message?.agent?.name ?? null,
  readAt: alert.readAt ? alert.readAt.toISOString() : null,
  createdAt: alert.createdAt.toISOString(),
  isAnnouncement: alert.isAnnouncement,
})
