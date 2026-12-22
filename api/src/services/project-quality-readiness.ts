import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam, knowledgeSpaceInTeamWhere } from '@nessie/db'
import {
  PROJECT_QUALITY_CHECK_IDS,
  ProjectQualityReadinessSchema,
  projectQualitySettingKey,
  readRepositorySource,
  repositoryVerified,
  StoredProjectQualityPreferencesSchema,
  type AuthorizedActionContext,
  type ProjectKickoff,
  type ProjectQualityCheckId,
  type ProjectQualityCheckItem,
  type ProjectQualityReadiness,
  type StoredProjectQualityPreferences,
  type UpdateProjectQualityReadinessBody,
} from '@nessie/schemas'
import { projectHasBrief } from '@nessie/team-admin'
import { readProjectKickoff } from './project-kickoff.js'
import { readStalledTicketActions, withStalledTickets } from './project-stalled-tickets.js'
import {
  isProjectSentryWebhookTrigger,
  readProjectDashboardSignals,
  type ProjectDashboardSignalsResult,
} from './project-dashboard-signals.js'

const SOFTWARE_BOARD_PROVIDERS = new Set(['github', 'gitlab', 'linear', 'jira', 'azure_devops'])
const ISSUE_TRACKER_APPS = new Set([
  'linear', 'jira', 'github', 'gitlab', 'azure-devops', 'clickup', 'asana', 'bitbucket', 'trello',
])
const CRASH_APPS = new Set(['sentry', 'bugsnag', 'rollbar', 'crashlytics'])
const MONITORING_APPS = new Set(['datadog', 'grafana', 'new-relic', 'pagerduty', 'prometheus', 'betterstack'])
const ANALYTICS_DEMAND_APPS = new Set([
  'posthog', 'google-analytics', 'mixpanel', 'amplitude', 'intercom', 'zendesk', 'freshdesk',
])
const SOFTWARE_SIGNAL_APPS = new Set([
  'sentry', 'github', 'gitlab', 'bitbucket', 'linear', 'jira', 'azure-devops',
  'datadog', 'grafana', 'new-relic', 'pagerduty', 'posthog', 'vercel', 't3-code',
])

const normalizeCatalogSlug = (name: string): string => {
  const lower = name.trim().toLowerCase()
  return lower.startsWith('nessie-') ? lower.slice('nessie-'.length) : lower
}

const uniq = (values: readonly string[]): string[] =>
  [...new Set(values.map((value) => value.trim()).filter(Boolean))].slice(0, 12)

const parsePreferences = (raw: unknown): StoredProjectQualityPreferences => {
  const parsed = StoredProjectQualityPreferencesSchema.safeParse(raw)
  return parsed.success ? parsed.data : { hidden: false, enabled: false, dismissed: [] }
}

export type ProjectQualitySignals = {
  projectId: string
  hasLiveVerificationTarget: boolean
  boardSourceProviders: readonly string[]
  bugTaskCount: number
  hasSentryTrigger: boolean
  hasVerifiedRepoTrigger: boolean
  connectedApps: ReadonlyArray<{ name: string; label: string; projectScoped: boolean }>
  hasDevThread: boolean
  hasDevelopmentDoc: boolean
  hasLinkedClientsTickets: boolean
  hasProjectBrief: boolean
}

/**
 * Pure, testable derivation of software quality & trackability checks from live
 * project/team signals + saved per-project dismissals.
 */
export const evaluateProjectQualityReadiness = (
  signals: ProjectQualitySignals,
  preferences: StoredProjectQualityPreferences,
  canManage: boolean,
  dashboardSignals: Partial<ProjectDashboardSignalsResult> = {},
  kickoff: ProjectKickoff | null = null,
): ProjectQualityReadiness => {
  const dismissed = new Set<ProjectQualityCheckId>(preferences.dismissed)
  const bugSources: string[] = []
  const crashSources: string[] = []
  const monitoringSources: string[] = []
  const analyticsSources: string[] = []
  let hasSoftwareApp = false

  for (const provider of signals.boardSourceProviders) bugSources.push(provider)
  if (signals.bugTaskCount > 0) bugSources.push('Nessie Board')
  if (signals.hasSentryTrigger) crashSources.push('Sentry Webhook')
  if (signals.hasLinkedClientsTickets) analyticsSources.push('Clients')

  let hasSentryReadApp = false
  for (const app of signals.connectedApps) {
    if (!app.projectScoped) continue
    const slug = normalizeCatalogSlug(app.name)
    const label = app.label.trim() || app.name.trim()
    if (SOFTWARE_SIGNAL_APPS.has(slug)) hasSoftwareApp = true
    if (ISSUE_TRACKER_APPS.has(slug)) bugSources.push(label)
    if (CRASH_APPS.has(slug)) {
      if (slug === 'sentry') {
        hasSentryReadApp = true
        crashSources.push(signals.hasSentryTrigger ? label : `${label} (read-only)`)
      } else {
        crashSources.push(label)
      }
    }
    if (MONITORING_APPS.has(slug)) monitoringSources.push(label)
    if (ANALYTICS_DEMAND_APPS.has(slug)) analyticsSources.push(label)
  }

  const hasSoftwareSignals = Boolean(
    signals.hasDevThread
    || signals.hasVerifiedRepoTrigger
    || signals.hasSentryTrigger
    || signals.hasLiveVerificationTarget
    || signals.hasDevelopmentDoc
    || signals.boardSourceProviders.some((p) => SOFTWARE_BOARD_PROVIDERS.has(p.toLowerCase()))
    || hasSoftwareApp,
  )

  const isSoftwareProject = !preferences.hidden && (preferences.enabled || hasSoftwareSignals)

  const detected: Record<ProjectQualityCheckId, string[]> = {
    project_brief: signals.hasProjectBrief ? ['project-brief.md'] : [],
    bug_tracking: uniq(bugSources),
    crash_reporting: uniq(crashSources),
    server_monitoring: uniq(monitoringSources),
    analytics_demand: uniq(analyticsSources),
    live_verification: signals.hasLiveVerificationTarget ? ['Live verification'] : [],
    development_playbook: signals.hasDevelopmentDoc ? ['development.md'] : [],
  }

  const hasSentryAppOnly = hasSentryReadApp && !signals.hasSentryTrigger
  const actionHrefById: Record<ProjectQualityCheckId, string> = {
    project_brief: `/projects/${signals.projectId}/docs`,
    bug_tracking: `/projects/${signals.projectId}/settings?section=boards`,
    crash_reporting: hasSentryAppOnly ? '/admin/automations' : '/admin/apps',
    server_monitoring: '/admin/apps',
    analytics_demand: '/admin/apps',
    live_verification: `/projects/${signals.projectId}/settings?section=verification`,
    development_playbook: `/projects/${signals.projectId}/docs`,
  }

  const checks: ProjectQualityCheckItem[] = PROJECT_QUALITY_CHECK_IDS.map((id) => {
    const sources = detected[id]
    const status = sources.length > 0 ? 'connected' : dismissed.has(id) ? 'dismissed' : 'missing'
    return {
      id,
      status,
      detectedSources: sources,
      actionHref: actionHrefById[id],
    }
  })

  const missingCount = isSoftwareProject
    ? checks.filter((item) => item.id !== 'project_brief' && item.status === 'missing').length
    : 0

  return ProjectQualityReadinessSchema.parse({
    projectId: signals.projectId,
    isSoftwareProject,
    hasSoftwareSignals,
    hidden: preferences.hidden,
    enabled: preferences.enabled,
    canManage,
    checks,
    missingCount,
    needsAction: dashboardSignals.needsAction ?? [],
    engineeringPulse: dashboardSignals.engineeringPulse ?? [],
    pressure: dashboardSignals.pressure ?? [],
    regressedCorrections: dashboardSignals.regressedCorrections ?? [],
    kickoff,
  })
}

export const readProjectQualityReadiness = async (
  prisma: PrismaClient,
  input: {
    actorContext: AuthorizedActionContext
    canManage: boolean
    liveVerificationTarget: unknown
    liveVerificationTargetRevision: number
    organizationId: string
    projectId: string
    teamId: string | null | undefined
  },
): Promise<ProjectQualityReadiness> => {
  const { actorContext, organizationId, teamId, projectId, canManage } = input
  const settingKey = projectQualitySettingKey(projectId)
  const hasTeam = isSelectedTeam(teamId)

  const [
    settingRow,
    boardSources,
    bugTaskCount,
    webhookTriggers,
    mcpInstances,
    devThreadCount,
    devDocCount,
    linkedClientsTicketCount,
    dashboardSignals,
    stalledTickets,
    hasProjectBrief,
    kickoff,
  ] = await Promise.all([
    hasTeam
      ? prisma.scopedSetting.findFirst({
        where: { organizationId, scope: 'team', teamId, key: settingKey },
        select: { value: true },
      })
      : Promise.resolve(null),
    prisma.boardSource.findMany({
      where: { organizationId, projectId },
      select: { provider: true },
      take: 20,
    }),
    prisma.task.count({
      where: {
        organizationId,
        projectId,
        archivedAt: null,
        type: { OR: [{ systemNameKey: 'bug' }, { normalizedName: 'bug' }] },
      },
    }),
    prisma.agentTrigger.findMany({
      where: {
        type: 'webhook',
        enabled: true,
        retiredAt: null,
        agent: { organizationId, deletedAt: null },
        OR: [
          { scopeProjectId: projectId },
          { config: { path: ['sentry', 'projectId'], equals: projectId } },
        ],
      },
      select: { config: true, scopeProjectId: true },
      take: 40,
    }),
    prisma.mcpServerInstance.findMany({
      where: {
        organizationId,
        lifecycleState: 'active',
        OR: [
          { scopeType: 'project', scopeId: projectId },
          { audienceProjectIds: { has: projectId } },
        ],
      },
      select: {
        scopeType: true,
        scopeId: true,
        audienceProjectIds: true,
        catalogEntry: { select: { name: true, label: true } },
      },
      take: 60,
    }),
    hasTeam
      ? prisma.devThreadLink.count({ where: { organizationId, teamId, projectId } })
      : Promise.resolve(0),
    hasTeam
      ? prisma.knowledgePage.findMany({
        where: {
          organizationId,
          deletedAt: null,
          documentRole: 'knowledge',
          kind: 'document',
          privateToAgentId: null,
          sensitivityTier: { not: 'restricted' },
          status: 'published',
          visibility: { not: 'private' },
          title: { in: ['development.md', 'developer.md'], mode: 'insensitive' },
          publishedVersion: {
            is: {
              body: { not: null },
              disclosureSources: { none: {} },
            },
          },
          OR: [
            {
              projectId,
              space: {
                AND: [knowledgeSpaceInTeamWhere(teamId, null)],
                deletedAt: null,
                organizationId,
                ownerAgentId: null,
                privateToAgentId: null,
                sensitivityTier: { not: 'restricted' },
                visibility: { in: ['organization', 'project'] },
              },
            },
            {
              space: {
                AND: [knowledgeSpaceInTeamWhere(teamId, null)],
                deletedAt: null,
                organizationId,
                ownerAgentId: null,
                privateToAgentId: null,
                sensitivityTier: { not: 'restricted' },
                teamId,
                visibility: 'team',
              },
            },
          ],
        },
        select: {
          projectId: true,
          space: { select: { visibility: true } },
          publishedVersion: {
            select: {
              body: true,
              basisScopes: { select: { scopeId: true, scopeType: true } },
            },
          },
        },
        take: 16,
      })
      : Promise.resolve([]),
    prisma.commsConversationTicket.count({
      where: {
        organizationId,
        taskId: { not: null },
        task: { projectId, archivedAt: null },
      },
    }),
    readProjectDashboardSignals(prisma, {
      actorContext,
      liveVerificationTargetRevision: input.liveVerificationTargetRevision,
      organizationId,
      teamId,
      projectId,
    }),
    readStalledTicketActions(prisma, { actorContext, organizationId, projectId }),
    projectHasBrief(prisma, { organizationId, projectId }),
    readProjectKickoff(prisma, { actorContext, organizationId, projectId, teamId }),
  ])

  let hasSentryTrigger = false
  let hasVerifiedRepoTrigger = false
  for (const trigger of webhookTriggers) {
    if (isProjectSentryWebhookTrigger(trigger.config, projectId)) hasSentryTrigger = true
    if (trigger.scopeProjectId === projectId) {
      const repo = readRepositorySource(trigger.config)
      if (repo && repositoryVerified(repo)) hasVerifiedRepoTrigger = true
    }
  }

  const connectedApps = mcpInstances.map((instance) => ({
    name: instance.catalogEntry.name,
    label: instance.catalogEntry.label,
    projectScoped:
      (instance.scopeType === 'project' && instance.scopeId === projectId)
      || instance.audienceProjectIds.includes(projectId),
  }))

  const hasDevelopmentDoc = hasTeam && devDocCount.some((doc) => {
    const version = doc.publishedVersion
    if (!version?.body?.trim()) return false
    const isTeamDoc = doc.space.visibility === 'team'
    return version.basisScopes.every((scope) => {
      if (isTeamDoc) return scope.scopeType === 'team' && scope.scopeId === teamId
      return (scope.scopeType === 'project' && scope.scopeId === projectId)
        || (scope.scopeType === 'team' && scope.scopeId === teamId)
    })
  })

  return evaluateProjectQualityReadiness(
    {
      projectId,
      hasLiveVerificationTarget: Boolean(input.liveVerificationTarget),
      boardSourceProviders: boardSources.map((source) => source.provider),
      bugTaskCount,
      hasSentryTrigger,
      hasVerifiedRepoTrigger,
      connectedApps,
      hasDevThread: devThreadCount > 0,
      hasDevelopmentDoc,
      hasLinkedClientsTickets: linkedClientsTicketCount > 0,
      hasProjectBrief,
    },
    parsePreferences(settingRow?.value),
    canManage,
    { ...dashboardSignals, needsAction: withStalledTickets(dashboardSignals.needsAction, stalledTickets) },
    kickoff,
  )
}

export const updateProjectQualityPreferences = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string
    projectId: string
    updatedByUserId: string
    patch: UpdateProjectQualityReadinessBody
  },
): Promise<StoredProjectQualityPreferences> => {
  const key = projectQualitySettingKey(input.projectId)
  return prisma.$transaction(async (tx) => {
    const existing = await tx.scopedSetting.findFirst({
      where: { organizationId: input.organizationId, scope: 'team', teamId: input.teamId, key },
      select: { id: true, value: true },
    })
    const current = parsePreferences(existing?.value)
    const dismissed = new Set<ProjectQualityCheckId>(current.dismissed)
    if (input.patch.dismissCheckId) dismissed.add(input.patch.dismissCheckId)
    if (input.patch.restoreCheckId) dismissed.delete(input.patch.restoreCheckId)

    const next: StoredProjectQualityPreferences = {
      hidden: input.patch.hidden !== undefined
        ? input.patch.hidden
        : input.patch.enabled === true
          ? false
          : current.hidden,
      enabled: input.patch.enabled !== undefined
        ? input.patch.enabled
        : input.patch.hidden === true
          ? false
          : current.enabled,
      dismissed: PROJECT_QUALITY_CHECK_IDS.filter((id) => dismissed.has(id)),
    }

    if (existing) {
      await tx.scopedSetting.update({
        where: { id: existing.id },
        data: { value: next, updatedByUserId: input.updatedByUserId },
      })
    } else {
      await tx.scopedSetting.create({
        data: {
          organizationId: input.organizationId,
          scope: 'team',
          teamId: input.teamId,
          key,
          value: next,
          updatedByUserId: input.updatedByUserId,
        },
      })
    }
    return next
  })
}
