import type { PrismaClient } from '@prisma/client'
import type { BudgetAlertDispatchJobPayload, UiLanguage } from '@nessie/schemas'
import type { PushPayload, WebPushCredentials } from '@nessie/push'
import { listNotificationOrganizationAdmins, type NotificationRecipientDeps } from '@nessie/team-admin'
import { budgetPeriodLabel, budgetScopeLabel, formatBudgetSpend, formatPushCopy } from './push-notification-copy.js'
import { shouldSuppressPushForPreferences } from './push-preferences.js'
import { defaultPushRetryDelayMs } from './push-retry.js'
import {
  deliverToRecipients,
  loadPushCredentials,
  type PushDeliveryPrisma,
  type PushDispatchSummary,
  type PushSenders,
} from './push-delivery-core.js'

/**
 * Worker consumer for the `budget.alert-dispatch` queue topic. A scope Budget
 * has crossed its warn threshold ('threshold') or first blocked a run
 * ('blocked') this period; the once-per-period dedupe was already claimed by the
 * `budget_alerts` marker before enqueue. This resolves the people who should
 * know — the organisation owners and admins who can inspect and change operational
 * budgets — writes each of them a durable `budget_alert` bell row, then filters
 * them by their push preferences and delivers through the shared
 * {@link deliverToRecipients} core, deep-linking to `/admin/usage`.
 *
 * The bell row comes first and does not depend on a device: an owner with no
 * registered phone or browser used to never hear of a budget at all. A push
 * preference silences the push, never the row — the rule mentions follow.
 *
 * This carries ONLY Nessie-local operational budget telemetry; it never touches
 * UOA customer credits/statements, which live on a separate surface.
 */

/** Minimal Prisma surface this handler touches — keeps tests light. */
export type BudgetAlertDispatchPrisma = PushDeliveryPrisma &
  Pick<PrismaClient,
    'budgetAlert' | 'organization' | 'organizationMember' | 'organizationPrincipal' | 'project' | 'team' | 'teamMember'
    | 'user' | 'userAlert'>

export type BudgetAlertDispatchDeps = {
  prisma: BudgetAlertDispatchPrisma
  /** Independently rotated key ring for stored APNs/FCM credentials. */
  encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput
  /** VAPID credentials for browser Web Push (when configured). */
  webPush?: WebPushCredentials
  /** Push senders, injected so tests can stub them (default: real network). */
  senders?: PushSenders
  /** Clock injection keeps preference filtering deterministic in tests. */
  now?: () => Date
  /** Retry backoff injection; tests pass zero to stay fast. */
  retryDelayMs?: (completedAttempt: number) => number
  notificationRoster?: NotificationRecipientDeps
}

/**
 * Budget management and the operational-usage page require organisation management access. Keep the
 * recipient set to the people who can act on the alert instead of taking a
 * project or team manager to a page they cannot read. Deactivated members are
 * excluded.
 */
type ResolvedBudgetScope = { teamId?: string; boundHierarchy: boolean }

const resolveBudgetScope = async (
  prisma: BudgetAlertDispatchPrisma,
  payload: BudgetAlertDispatchJobPayload,
): Promise<ResolvedBudgetScope> => {
  if (payload.scopeType === 'team') {
    const team = await prisma.team.findFirst({
      where: { id: payload.scopeId, project: { organizationId: payload.organizationId } },
      select: { id: true, externalOrgId: true, externalTeamId: true,
        project: { select: { organization: { select: { externalOrgId: true } } } } },
    })
    if (!team) throw new Error('Budget team scope is missing from its organization.')
    const bound = Boolean(team.project.organization.externalOrgId || team.externalOrgId || team.externalTeamId)
    return { teamId: team.id, boundHierarchy: bound }
  } else if (payload.scopeType === 'project') {
    const project = await prisma.project.findFirst({
      where: { id: payload.scopeId, organizationId: payload.organizationId },
      select: {
        teamId: true,
        organization: { select: { externalOrgId: true } },
        teams: { select: { id: true, externalOrgId: true, externalTeamId: true } },
      },
    })
    if (!project) throw new Error('Budget project is missing from its organization.')
    const teamId = project.teamId ?? (project.teams.length === 1 ? project.teams[0]?.id : undefined)
    if (!teamId) throw new Error('Budget project has no owning team.')
    if (!project.teamId && project.teams.length > 1) {
      throw new Error('Budget project has more than one possible owning team.')
    }
    const boundHierarchy = project.teams.some((team) => Boolean(
      project.organization.externalOrgId || team.externalOrgId || team.externalTeamId,
    ))
    return { teamId, boundHierarchy }
  }
  const organization = await prisma.organization.findUnique({
    where: { id: payload.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw new Error('Budget organization scope is missing.')
  return { boundHierarchy: Boolean(organization.externalOrgId) }
}

const resolveRecipientUserIds = async (
  prisma: BudgetAlertDispatchPrisma,
  payload: BudgetAlertDispatchJobPayload,
  scope: ResolvedBudgetScope,
  notificationRoster: NotificationRecipientDeps = {},
): Promise<string[]> => {
  return listNotificationOrganizationAdmins(
    prisma,
    { organizationId: payload.organizationId, ...(scope.teamId ? { teamId: scope.teamId } : {}) },
    notificationRoster,
  )
}

const buildBudgetAlertPayload = (payload: BudgetAlertDispatchJobPayload, locale: UiLanguage = 'en-GB'): PushPayload => {
  const scope = budgetScopeLabel(locale, payload.scopeType, payload.scopeName ?? '')
  const title = payload.kind === 'blocked'
    ? formatPushCopy(locale, 'budgetBlockedTitle', { scope })
    : formatPushCopy(locale, payload.percentUsed === null ? 'budgetThresholdTitle' : 'budgetThresholdWithPercentTitle', {
      scope,
      percent: payload.percentUsed === null ? '' : new Intl.NumberFormat(locale).format(payload.percentUsed),
    })
  const hasStats = payload.spentTokens !== undefined
    && payload.costLimitUsd !== undefined
  const body = hasStats
    ? formatPushCopy(locale, 'budgetThresholdBody', {
      scope,
      percent: payload.percentUsed === null ? '' : `${new Intl.NumberFormat(locale).format(payload.percentUsed)}% — `,
      spend: `${payload.costLimitUsd !== null ? formatPushCopy(locale, 'budgetEstimatePrefix') : ''}${formatBudgetSpend(locale, {
        costLimitUsd: payload.costLimitUsd ?? null,
        spentUsd: payload.spentUsd ?? null,
        spentTokens: payload.spentTokens ?? 0,
        tokenLimit: payload.tokenLimit ?? null,
      })}`,
      period: budgetPeriodLabel(locale, payload.period),
    })
    : formatPushCopy(locale, 'budgetLegacyBody')
  return {
    title,
    body,
    data: {
      kind: payload.kind,
      scopeType: payload.scopeType,
      scopeId: payload.scopeId,
      url: '/admin/usage',
    },
    collapseId: `budget:${payload.scopeType}:${payload.scopeId}:${payload.kind}`,
  }
}

/**
 * One bell row per owner, pointing at the marker the enqueue claimed. The event
 * key mirrors the enqueue's idempotency key, so a redelivered job writes
 * nothing twice (`user_alerts (user_id, event_key)` is unique) while next
 * period's alert for the same budget is a new row. A job enqueued by a replica
 * of the previous build carries no `periodStart`, so it cannot name its marker
 * and rings the push alone, as every budget alert did before.
 */
const writeBudgetAlertRows = async (
  prisma: BudgetAlertDispatchPrisma,
  payload: BudgetAlertDispatchJobPayload,
  recipientIds: readonly string[],
): Promise<number> => {
  if (!payload.periodStart || recipientIds.length === 0) return 0
  const marker = await prisma.budgetAlert.findUnique({
    where: {
      scopeType_scopeId_periodStart_kind: {
        kind: payload.kind,
        periodStart: new Date(payload.periodStart),
        scopeId: payload.scopeId,
        scopeType: payload.scopeType,
      },
    },
    select: { id: true, organizationId: true },
  })
  if (!marker || marker.organizationId !== payload.organizationId) return 0
  const eventKey = `budget-alert:${payload.scopeType}:${payload.scopeId}:${payload.periodStart}:${payload.kind}`
  const written = await prisma.userAlert.createMany({
    data: recipientIds.map((userId) => ({
      budgetAlertId: marker.id,
      eventKey,
      kind: 'budget_alert' as const,
      organizationId: payload.organizationId,
      userId,
    })),
    skipDuplicates: true,
  })
  return written.count
}

export const handleBudgetAlertDispatch = async (
  deps: BudgetAlertDispatchDeps,
  payload: BudgetAlertDispatchJobPayload,
): Promise<PushDispatchSummary> => {
  const summary: PushDispatchSummary = { sent: 0, failed: 0, pruned: 0 }
  const retryDelayMs = deps.retryDelayMs ?? defaultPushRetryDelayMs
  const webPushEnabled = Boolean(deps.webPush)

  const resolvedScope = await resolveBudgetScope(deps.prisma, payload)
  const dispatchPayload: BudgetAlertDispatchJobPayload = { ...payload }
  if (resolvedScope.boundHierarchy) {
    delete dispatchPayload.scopeName
    dispatchPayload.reason = 'A budget alert needs review.'
    dispatchPayload.scopeLabel = payload.scopeType === 'team' ? 'Team budget'
      : payload.scopeType === 'project' ? 'Project budget' : 'Organisation budget'
  }
  const candidateIds = await resolveRecipientUserIds(
    deps.prisma, payload, resolvedScope, deps.notificationRoster,
  )
  if (candidateIds.length === 0) {
    return summary
  }
  await writeBudgetAlertRows(deps.prisma, payload, candidateIds)

  const { apnsCreds, fcmCreds } = await loadPushCredentials(deps)
  if (!apnsCreds && !fcmCreds && !webPushEnabled) {
    return summary
  }

  const users = await deps.prisma.user.findMany({
    where: { id: { in: candidateIds } },
    select: { id: true, preferences: true },
  })
  const now = deps.now?.() ?? new Date()
  const recipientIds = users
    .filter((user) => !shouldSuppressPushForPreferences(user.preferences, now, 'budgetAlerts'))
    .map((user) => user.id)
  if (recipientIds.length === 0) {
    return summary
  }

  const delivered = await deliverToRecipients({
    prisma: deps.prisma,
    apnsCreds,
    fcmCreds,
    ...(deps.webPush ? { webPush: deps.webPush } : {}),
    ...(deps.senders ? { senders: deps.senders } : {}),
    retryDelayMs,
    payload: buildBudgetAlertPayload(dispatchPayload),
    payloadForLocale: (locale) => buildBudgetAlertPayload(dispatchPayload, locale),
    recipientIds,
    organizationId: payload.organizationId,
    deepLinkUrl: '/admin/usage',
    messageId: null,
    // Mirrors the enqueue key (`budget-alert:<scope>:<periodStart>:<kind>`), so
    // a redelivered job rings nothing twice while the next period's alert for
    // the same scope is a different notification and still rings. A job from a
    // pre-deploy instance carries no `periodStart` and falls back to the coarse
    // period label, which no job enqueued after the deploy can collide with.
    notificationKey: [
      'push:budget',
      payload.scopeType,
      payload.scopeId,
      payload.kind,
      payload.periodStart ?? `period:${payload.period}`,
    ].join(':'),
    surface: { kind: 'ops_usage' },
    now: deps.now ?? (() => new Date()),
  })
  summary.sent += delivered.sent
  summary.failed += delivered.failed
  summary.pruned += delivered.pruned

  console.log('[budget-alert-dispatch] done', {
    organizationId: payload.organizationId,
    scopeType: payload.scopeType,
    scopeId: payload.scopeId,
    kind: payload.kind,
    recipients: recipientIds.length,
    sent: summary.sent,
    failed: summary.failed,
    pruned: summary.pruned,
  })

  return summary
}
