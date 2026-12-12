import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient, UserAlertKind } from '@prisma/client'
import { sectionAlertFilter } from './alert-section-access.js'
import { visibleUserAlertWhere } from '@nessie/db'
import {
  AgentStoreAlertReasonSchema,
  buildPage,
  decodeKeysetCursor,
  resolvePageLimit,
  type PaginationDirection,
  type PaginationMeta,
  ClientsAttentionSummarySchema,
  ConnectionHealthAlertMetadataSchema,
  ExecutorFolderSyncAlertSummarySchema,
  ExecutorSessionAlertMetadataSchema,
  SmsApplicationDecisionSummarySchema,
} from '@nessie/schemas'
import { z } from 'zod'

import {
  BillingAttentionKindSchema,
  TeamInvitationAlertMetadataSchema,
  type UserAlertRecord,
} from '../contracts/alerts.js'
import { readVisibleAlertPage } from './alert-page.js'
import { withBudgetScopeNames } from './budget-scope-names.js'
import { consumeAlertReaderAuthority, type AlertReader, type AlertReaderInput } from './alert-reader-authority.js'
import type { UserAlertReaderAuthority } from '@nessie/db'

// User alerts (#246): org-scoped, per-user reads of the durable UserAlert
// store. Every query is pinned to BOTH the caller's organization and the
// caller's user id — alerts are private to their recipient.

const alertInclude = {
  task: { select: { projectId: true } },
  message: { select: { id: true, rootMessageId: true, agentId: true, agent: { select: { name: true } } } },
  channel: { select: { label: true } },
  actorUser: { select: { displayName: true, uoaSub: true } },
  actorAgent: { select: { name: true } },
  automaticMembershipRule: { select: { team: { select: { name: true,externalTeamId:true } } } },
  trigger: { select: { name: true } },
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

type AlertWithRelations = Prisma.UserAlertGetPayload<{ include: typeof alertInclude }>

const alertProjectId = (alert: Pick<AlertWithRelations, 'kind' | 'projectId' | 'task'>) =>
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

/** The names of the budgets a page of alerts reports, read once per page. */
const budgetScopeNamesFor = async (
  prisma: PrismaClient,
  organizationId: string,
  alerts: readonly AlertWithRelations[],
): Promise<BudgetScopeNames> => {
  const scopes = alerts.flatMap((alert) => (alert.budgetAlert ? [alert.budgetAlert] : []))
  if (scopes.length === 0) return new Map()
  const named = await withBudgetScopeNames(prisma, organizationId, scopes)
  return new Map(named.map((scope) => [budgetScopeKey(scope), scope.scopeName]))
}

const mapAlertRecord = (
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
  ...(alert.kind === 'trigger_machine_access' ? { triggerName: alert.trigger?.name ?? null } : {}),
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

type ReaderInput = AlertReaderInput & {
  currentTeamIds?: string[]
  /** The request's one admission (`admitAlertReader`); without it the read consumes its own. */
  reader?: AlertReader
}

/** The reader's authority and announcement teams: the request's admission, or one consumed here. */
const resolveReader = async (
  prisma: PrismaClient, input: ReaderInput,
): Promise<{ currentAuthority?: UserAlertReaderAuthority; currentTeamIds?: string[] }> =>
  input.reader ?? { currentAuthority: await consumeAlertReaderAuthority(prisma, input),
    currentTeamIds: input.currentTeamIds }

// An announcement is the team's whose room it is in: a shared room's team is
// its channel root's (`Project.teamId`), never its hidden system team.
const announcementVisibilityWhere = (teamIds?: string[]): Prisma.UserAlertWhereInput =>
  teamIds === undefined ? {} : { OR: [
    { isAnnouncement: false },
    { channel: { is: { project: { is: { teamId: { in: teamIds } } } } } },
    { channel: { is: { teamId: { in: teamIds } } } },
  ] }

/** Distinct alert kinds present for this recipient, used to prune the 25-arm visibility OR in SQL. */
const loadPresentAlertKinds = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  where: Prisma.UserAlertWhereInput,
): Promise<UserAlertKind[] | undefined> => {
  if (typeof prisma.userAlert?.findMany !== 'function') return undefined
  const rows = await prisma.userAlert.findMany({
    where,
    distinct: ['kind'],
    select: { kind: true },
  })
  return [...new Set(rows.map((row) => row.kind))]
}

export const listUserAlerts = async (
  prisma: PrismaClient,
  input: {
    sourceActor?: AlertReaderInput['sourceActor']
    organizationId: string
    userId: string
    cursor?: string
    direction?: PaginationDirection
    limit?: number
    unreadOnly?: boolean
    /** Count every matching record for `meta.total`. Only the full Alerts page asks; the bell does not. */
    includeTotal?: boolean
    currentTeamIds?: string[]
    reader?: AlertReader
    personNames?: (ids: readonly string[]) => Promise<ReadonlyMap<string, string | null>>
    /** The reader's selected team (`visibleUserAlertWhere`): the bell is that team's. */
    teamId: string
  },
): Promise<{
  // The paged-list contract: `data` IS the page of records and `meta` carries
  // the cursors and, when asked for, the total (docs/standards/design-system.md
  // → "a big element is one contract from the API to the pixel"). The unread
  // count is its own fact and is served by
  // `GET /api/v1/messaging/alerts/summary`; returning it inside the page made this endpoint
  // the one list `usePagedList` could not read.
  data: UserAlertRecord[]
  meta: PaginationMeta
}> => {
  const limit = resolvePageLimit(input.limit)
  const recipientWhere: Prisma.UserAlertWhereInput = {
    organizationId: input.organizationId,
    userId: input.userId,
    ...(input.unreadOnly ? { readAt: null } : {}),
  }
  const [{ currentAuthority, currentTeamIds }, sectionFilter, presentKinds] = await Promise.all([
    resolveReader(prisma, input),
    sectionAlertFilter(prisma, input),
    loadPresentAlertKinds(prisma, recipientWhere),
  ])
  const parsed = decodeKeysetCursor(input.cursor)
  if (presentKinds && presentKinds.length === 0) {
    const empty = buildPage({
      direction: input.direction,
      hasCursor: Boolean(parsed),
      limit,
      rows: [] as AlertWithRelations[],
      total: input.includeTotal ? 0 : undefined,
    })
    return { data: [], meta: empty.meta }
  }
  const conditions: Prisma.UserAlertWhereInput[] = [
    visibleUserAlertWhere({ ...input, currentAuthority, onlyKinds: presentKinds }), sectionFilter,
    announcementVisibilityWhere(currentTeamIds),
    ...(input.unreadOnly ? [{ readAt: null }] : []),
  ]

  // The total is counted against the same filters before the cursor is applied;
  // run it alongside the page read when requested so both share one round trip.
  const [total, rows] = await Promise.all([
    input.includeTotal ? prisma.userAlert.count({ where: { AND: conditions } }) : Promise.resolve(undefined),
    readVisibleAlertPage(prisma, {
      recipient: recipientWhere,
      visible: { AND: conditions },
      cursor: parsed,
      backwards: input.direction === 'backward',
      take: limit + 1,
      read: (where, orderBy) => prisma.userAlert.findMany({ where, orderBy, include: alertInclude }),
    }),
  ])

  const page = buildPage({
    direction: input.direction,
    hasCursor: Boolean(parsed),
    limit,
    rows,
    total,
  })

  const [budgetScopeNames, names] = await Promise.all([
    budgetScopeNamesFor(prisma, input.organizationId, page.data),
    input.personNames?.(page.data.flatMap((alert) => alert.actorUserId ? [alert.actorUserId] : []))
      ?? Promise.resolve(undefined),
  ])
  return {
    data: page.data.map((alert) => mapAlertRecord(alert, budgetScopeNames, names)),
    meta: page.meta,
  }
}

export type MarkUserAlertsReadResult = {
  read: number
  unreadCount: number
  readAt: Date
  // Channel ids that had alerts marked read. Existing channel-scoped realtime
  // frames can synchronize these safely; private attention kinds reconcile by
  // their short client refresh instead of being exposed to another channel.
  readAlerts: { id: string; channelId: string | null }[]
}

type AttentionSummarySection = {
  projects: Record<string, number>
  total: number
  versions: Record<string, string>
}

type AttentionSummaryAccumulator = AttentionSummarySection & {
  alertIds: Record<string, string[]>
}

const attentionVersion = (alertIds: string[]): string =>
  createHash('sha256').update(alertIds.sort().join(',')).digest('base64url')

const finalizeAttentionSummary = (
  section: AttentionSummaryAccumulator,
): AttentionSummarySection => {
  for (const [projectId, alertIds] of Object.entries(section.alertIds)) {
    section.versions[projectId] = attentionVersion(alertIds)
  }
  return { projects: section.projects, total: section.total, versions: section.versions }
}

export const getAttentionSummary = async (
  prisma: PrismaClient,
  input: ReaderInput,
): Promise<{
  assignedWork: AttentionSummarySection
  knowledge: AttentionSummarySection
  unreadCount: number
}> => {
  const [{ currentAuthority, currentTeamIds }, sectionFilter, presentKinds] = await Promise.all([
    resolveReader(prisma, input),
    sectionAlertFilter(prisma, input),
    loadPresentAlertKinds(prisma, {
      organizationId: input.organizationId,
      userId: input.userId,
      readAt: null,
    }),
  ])
  if (presentKinds && presentKinds.length === 0) {
    return {
      assignedWork: { projects: {}, total: 0, versions: {} },
      knowledge: { projects: {}, total: 0, versions: {} },
      unreadCount: 0,
    }
  }
  // One pass over the visibility predicate answers both the unread count and
  // the two surface sections: every unread visible row, by id, kind and project.
  const rows = await prisma.userAlert.findMany({
    where: {
      AND: [
        visibleUserAlertWhere({ ...input, currentAuthority, onlyKinds: presentKinds }),
        sectionFilter,
        announcementVisibilityWhere(currentTeamIds),
      ],
      readAt: null,
    },
    select: { id: true, kind: true, projectId: true, task: alertInclude.task },
  })
  const assignedWork: AttentionSummaryAccumulator = {
    projects: {}, total: 0, versions: {}, alertIds: {},
  }
  const knowledge: AttentionSummaryAccumulator = {
    projects: {}, total: 0, versions: {}, alertIds: {},
  }
  for (const row of rows) {
    if (row.kind !== 'task_assigned' && row.kind !== 'knowledge_published') continue
    const category = row.kind === 'task_assigned' ? assignedWork : knowledge
    category.total += 1
    const projectId = alertProjectId(row)
    if (!projectId) continue
    category.projects[projectId] = (category.projects[projectId] ?? 0) + 1
    const alertIds = category.alertIds[projectId] ?? []
    alertIds.push(row.id)
    category.alertIds[projectId] = alertIds
  }
  return {
    assignedWork: finalizeAttentionSummary(assignedWork),
    knowledge: finalizeAttentionSummary(knowledge),
    unreadCount: rows.length,
  }
}

export const markUserAlertsRead = async (
  prisma: PrismaClient,
  input: {
    sourceActor?: AlertReaderInput['sourceActor']
    organizationId: string
    userId: string
    ids?: string[]
    all?: boolean
    /** Fresh UOA capability; applies only to organisation funding-request notices. */
    billingAuthority?: Pick<UserAlertReaderAuthority, 'billingManager' | 'billingScopeKey'>
    surface?: {
      kind: 'task_assigned' | 'knowledge_published'
      projectId: string
    }
    currentTeamIds?: string[]
    /** The reader's selected team (`visibleUserAlertWhere`): the bell is that team's. */
    teamId: string
  },
): Promise<MarkUserAlertsReadResult> => prisma.$transaction(async tx => {
  const [admitted, sectionFilter, presentKinds] = await Promise.all([
    consumeAlertReaderAuthority(tx, input),
    sectionAlertFilter(tx, input),
    loadPresentAlertKinds(tx, {
      organizationId: input.organizationId,
      userId: input.userId,
      readAt: null,
    }),
  ])
  const currentAuthority = admitted ? { ...admitted, ...input.billingAuthority } : undefined
  if (presentKinds && presentKinds.length === 0) {
    return { read: 0, unreadCount: 0, readAt: new Date(), readAlerts: [] }
  }
  const surfaceWhere: Prisma.UserAlertWhereInput | null = input.surface
    ? {
        kind: input.surface.kind,
        ...(input.surface.kind === 'task_assigned'
          ? { task: { is: { projectId: input.surface.projectId } } }
          : { projectId: input.surface.projectId }),
      }
    : null
  const where: Prisma.UserAlertWhereInput = {
    AND: [
      visibleUserAlertWhere({ ...input, currentAuthority, onlyKinds: presentKinds }),
      announcementVisibilityWhere(input.currentTeamIds), sectionFilter,
      { readAt: null },
      ...(surfaceWhere ? [surfaceWhere] : input.all ? [] : [{ id: { in: input.ids ?? [] } }]),
    ],
  }

  // Read the affected rows first so the route can publish per-channel
  // `alert.read` realtime events; updateMany returns only a count. For a
  // project surface this is also the server-side snapshot: the exact IDs are
  // repeated below, so an alert committed after this select cannot be cleared.
  const readAlerts = await tx.userAlert.findMany({
    where,
    select: { id: true, channelId: true },
  })
  const readAt = new Date()
  let read = 0
  if (readAlerts.length > 0) {
    await consumeAlertReaderAuthority(tx, input)
    const updated = await tx.userAlert.updateMany({
      // Repeat the complete authorization/lifecycle predicate at mutation
      // time. A task reassignment or access revocation between the selection
      // and this write must not let a stale screen alter an unrelated row.
      where: {
        AND: [
          where,
          { id: { in: readAlerts.map((alert) => alert.id) } },
        ],
      },
      data: { readAt },
    })
    read = updated.count
  }

  return {
    read,
    unreadCount: await tx.userAlert.count({
      where: {
        AND: [
          visibleUserAlertWhere({ ...input, currentAuthority, onlyKinds: presentKinds }),
          sectionFilter,
          announcementVisibilityWhere(input.currentTeamIds),
          { readAt: null },
        ],
      },
    }),
    readAt,
    readAlerts,
  }
})
