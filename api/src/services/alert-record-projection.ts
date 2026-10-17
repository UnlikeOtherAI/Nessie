import type { Prisma, PrismaClient } from '@prisma/client'
import type { UserAlertCurrentAuthority } from '@nessie/db'
import {
  AgentStoreAlertReasonSchema,
  type UoaSessionIdentity,
  ClientsAttentionSummarySchema,
  SmsApplicationDecisionSummarySchema,
} from '@nessie/schemas'
import { isUoaConfigured, readUoaTeamName } from '@nessie/team-admin'
import { z } from 'zod'

import {
  BillingAttentionKindSchema,
  TeamInvitationAlertMetadataSchema,
  type UserAlertRecord,
} from '../contracts/alerts.js'
import { withBudgetScopeNames } from './budget-scope-names.js'

export const alertInclude = {
  message: { select: { id: true, rootMessageId: true, agentId: true, agent: { select: { name: true } } } },
  channel: { select: { label: true } },
  actorUser: { select: { displayName: true, uoaSub: true } },
  actorAgent: { select: { name: true } },
  automaticMembershipRule: { select: { team: { select: {
    id: true,
    name: true,
    systemManaged: true,
    externalOrgId: true,
    externalTeamId: true,
    project: { select: {
      organizationId: true,
      organization: { select: { externalOrgId: true } },
    } },
  } } } },
  trigger: { select: { name: true } },
  budgetAlert: {
    select: { kind: true, percentUsed: true, period: true, scopeId: true, scopeType: true },
  },
  commsEndpoint: { select: { provider: true, label: true } },
  commsConversation: {
    select: {
      streams: {
        orderBy: { streamId: 'asc' },
        take: 1,
        select: { stream: { select: { customerDisplayName: true } } },
      },
    },
  },
  productTeamEnablement: { select: { team: { select: {
    id: true,
    name: true,
    systemManaged: true,
    externalOrgId: true,
    externalTeamId: true,
    project: { select: {
      organizationId: true,
      organization: { select: { externalOrgId: true } },
    } },
  } } } },
  agentListingVersion: { select: { id: true, number: true, listing: { select: { name: true, slug: true } } } },
} satisfies Prisma.UserAlertInclude

export type AlertWithRelations = Prisma.UserAlertGetPayload<{ include: typeof alertInclude }>
type AlertTeam = NonNullable<AlertWithRelations['automaticMembershipRule']>['team']

const invitationReferences = TeamInvitationAlertMetadataSchema.omit({
  teamName: true, orgName: true, invitedBy: true,
}).strip()

const alertMetadata = (alert: AlertWithRelations): UserAlertRecord['metadata'] => {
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
type AlertTeamNames = Map<string, string | null>

const budgetScopeKey = (scope: { scopeType: string; scopeId: string }): string =>
  `${scope.scopeType}:${scope.scopeId}`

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

const ClientsAttentionMetadataSchema = z.object({
  reason: ClientsAttentionSummarySchema.shape.reason,
})

const clientsAttentionSummary = (alert: AlertWithRelations): UserAlertRecord['clientsAttention'] => {
  const parsed = ClientsAttentionMetadataSchema.safeParse(alert.metadata)
  const endpoint = alert.commsEndpoint
  if (!parsed.success || !endpoint) return null
  const { reason } = parsed.data
  if (reason === 'channel_needs_reconnecting') {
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

const budgetScopeNamesFor = async (
  prisma: PrismaClient,
  organizationId: string,
  alerts: readonly AlertWithRelations[],
  uoaIdentity?: UoaSessionIdentity,
): Promise<BudgetScopeNames> => {
  const scopes = alerts.flatMap((alert) => (alert.budgetAlert ? [alert.budgetAlert] : []))
  if (scopes.length === 0) return new Map()
  const named = await withBudgetScopeNames(prisma, organizationId, scopes, { uoaIdentity })
  return new Map(named.map((scope) => [budgetScopeKey(scope), scope.scopeName]))
}

const alertTeamNamesFor = async (
  prisma: PrismaClient,
  alerts: readonly AlertWithRelations[],
  input: {
    organizationId: string
    teamId: string
    userId: string
    currentAuthority?: UserAlertCurrentAuthority
    uoaIdentity?: UoaSessionIdentity
    readTeamName?: typeof readUoaTeamName
    uoaConfigured?: boolean
  },
): Promise<AlertTeamNames> => {
  const teams = new Map<string, AlertTeam>()
  for (const alert of alerts) {
    const team = alert.kind === 'deep_crm_tools_changed' || alert.kind === 'deep_crm_sync_health'
      ? alert.productTeamEnablement?.team
      : alert.kind === 'automatic_membership_health'
        ? alert.automaticMembershipRule?.team
        : null
    if (team?.id === input.teamId) teams.set(team.id, team)
  }
  const names: AlertTeamNames = new Map()
  const uoaConfigured = input.uoaConfigured ?? isUoaConfigured()
  const boundTeamNeeds = [...teams.values()].some((team) =>
    Boolean(team.project.organization.externalOrgId || team.externalOrgId || team.externalTeamId))
  const principal = boundTeamNeeds && input.uoaIdentity && input.currentAuthority
    ? await prisma.organizationPrincipal.findFirst({
      where: {
        organizationId: input.organizationId,
        userId: input.userId,
        uoaSub: input.uoaIdentity.subject,
      },
      select: { userId: true },
    })
    : null
  const identityMatchesPrincipal = Boolean(principal)
  for (const [teamId, team] of teams) {
    if (team.project.organizationId !== input.organizationId) {
      names.set(teamId, null)
      continue
    }
    const organizationExternalOrgId = team.project.organization.externalOrgId
    const productOwnedSystemTeam = team.systemManaged
      && !team.externalOrgId
      && !team.externalTeamId
    if (productOwnedSystemTeam) {
      names.set(teamId, team.name)
      continue
    }
    const bound = Boolean(organizationExternalOrgId || team.externalOrgId || team.externalTeamId)
    if (!bound) {
      names.set(teamId, uoaConfigured ? null : team.name)
      continue
    }
    if (
      !input.uoaIdentity
      || !identityMatchesPrincipal
      || !input.currentAuthority
      || input.currentAuthority.kind !== 'uoa'
      || input.currentAuthority.organizationId !== input.organizationId
      || input.currentAuthority.userId !== input.userId
      || input.currentAuthority.selectedTeamId !== input.teamId
      || !team.externalTeamId
      || input.currentAuthority.selectedExternalTeamId !== team.externalTeamId
      || !input.currentAuthority.localTeamIds.includes(team.id)
      || !input.currentAuthority.externalTeamIds.includes(team.externalTeamId)
      || !organizationExternalOrgId
      || input.uoaIdentity.organizationId !== organizationExternalOrgId
      || team.externalOrgId !== organizationExternalOrgId
    ) {
      names.set(teamId, null)
      continue
    }
    names.set(teamId, await (input.readTeamName ?? readUoaTeamName)(
      { externalOrgId: organizationExternalOrgId, externalTeamId: team.externalTeamId },
      input.uoaIdentity,
    ))
  }
  return names
}

const mapAlertRecord = (
  alert: AlertWithRelations,
  budgetScopeNames: BudgetScopeNames,
  personNames: ReadonlyMap<string, string>,
  teamNames: AlertTeamNames,
): UserAlertRecord => ({
  id: alert.id,
  kind: alert.kind,
  messageId: alert.messageId,
  rootMessageId: alert.message ? alert.message.rootMessageId ?? alert.message.id : null,
  threadId: alert.threadId,
  channelId: alert.channelId,
  channelLabel: alert.channel?.label ?? null,
  projectId: alert.projectId ?? null,
  taskId: alert.taskId ?? null,
  taskSetId: alert.taskSetId ?? null,
  knowledgePageId: alert.knowledgePageId ?? null,
  triggerId: alert.triggerId ?? null,
  ...(alert.kind === 'trigger_machine_access' ? { triggerName: alert.trigger?.name ?? null } : {}),
  automaticMembershipRuleId: alert.automaticMembershipRuleId ?? null,
  automaticMembershipRuleTeamName: teamNames.get(alert.automaticMembershipRule?.team.id ?? '') ?? null,
  boardSourceId: alert.boardSourceId ?? null,
  workflowRunId: alert.workflowRunId ?? null,
  callId: alert.callId ?? null,
  localInferenceHostId: alert.localInferenceHostId ?? null,
  localInferenceBindingId: alert.localInferenceBindingId ?? null,
  ...(alert.kind === 'budget_alert' ? { budgetAlert: budgetAlertSummary(alert, budgetScopeNames) } : {}),
  ...(alert.kind === 'clients_attention'
    ? { commsEndpointId: alert.commsEndpointId, commsConversationId: alert.commsConversationId,
      clientsAttention: clientsAttentionSummary(alert) }
    : {}),
  ...(alert.kind === 'deep_crm_tools_changed' || alert.kind === 'deep_crm_sync_health'
    ? { deepCrmTeamName: teamNames.get(alert.productTeamEnablement?.team.id ?? '') ?? null }
    : {}),
  ...(alert.kind === 'billing_attention' || alert.kind === 'billing_funding_request'
    ? { billingTeamId: alert.billingTeamId, billingAttention: billingAttentionKind(alert) }
    : {}),
  ...(alert.kind === 'agent_store' ? { agentStore: agentStoreSummary(alert) } : {}),
  ...(alert.kind === 'sms_application_decision'
    ? { smsApplicationDecision: SmsApplicationDecisionSummarySchema.safeParse(alert.metadata).data ?? null }
    : {}),
  metadata: alertMetadata(alert),
  actorUserId: alert.actorUserId,
  actorAgentId: alert.actorAgentId ?? alert.message?.agentId ?? null,
  actorDisplayName: (personNames.has(alert.actorUserId ?? '')
    ? personNames.get(alert.actorUserId ?? '')
    : alert.actorUser?.uoaSub ? null : alert.actorUser?.displayName)
    ?? alert.actorAgent?.name ?? alert.message?.agent?.name ?? null,
  readAt: alert.readAt ? alert.readAt.toISOString() : null,
  createdAt: alert.createdAt.toISOString(),
  isAnnouncement: alert.isAnnouncement,
})

export const projectAlertRecords = async (
  prisma: PrismaClient,
  alerts: readonly AlertWithRelations[],
  input: {
    organizationId: string
    teamId: string
    userId: string
    currentAuthority?: UserAlertCurrentAuthority
    uoaIdentity?: UoaSessionIdentity
    personNames?: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>
    readTeamName?: typeof readUoaTeamName
    uoaConfigured?: boolean
  },
): Promise<UserAlertRecord[]> => {
  const [budgetScopeNames, personNames, teamNames] = await Promise.all([
    budgetScopeNamesFor(prisma, input.organizationId, alerts, input.uoaIdentity),
    input.personNames?.(alerts.flatMap((alert) => alert.actorUserId ? [alert.actorUserId] : []))
      ?? Promise.resolve(new Map<string, string>()),
    alertTeamNamesFor(prisma, alerts, input),
  ])
  return alerts.map((alert) => mapAlertRecord(alert, budgetScopeNames, personNames, teamNames))
}
