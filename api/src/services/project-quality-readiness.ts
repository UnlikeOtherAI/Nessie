import type { PrismaClient } from '@prisma/client'
import {
  readProjectDashboardSignals,
  type ProjectDashboardSignalsResult,
} from './project-dashboard-signals.js'
import { isSelectedTeam } from '@nessie/db'
import {
  PROJECT_QUALITY_CHECK_IDS,
  ProjectQualityReadinessSchema,
  projectQualitySettingKey,
  readRepositorySource,
  repositoryVerified,
  StoredProjectQualityPreferencesSchema,
  type ProjectQualityCheckId,
  type ProjectQualityCheckItem,
  type ProjectQualityReadiness,
  type StoredProjectQualityPreferences,
  type UpdateProjectQualityReadinessBody,
} from '@nessie/schemas'

const SOFTWARE_BOARD_PROVIDERS = new Set(['github', 'gitlab', 'linear', 'jira', 'azure_devops'])
const ISSUE_TRACKER_APPS = new Set([
  'linear', 'jira', 'github', 'gitlab', 'azure-devops', 'clickup', 'asana', 'bitbucket', 'trello',
])
const CRASH_APPS = new Set(['sentry'])
const MONITORING_APPS = new Set([
  'datadog', 'grafana', 'new-relic', 'pagerduty', 'cloudflare',
  'amazon-web-services', 'google-cloud', 'microsoft-azure',
])
const ANALYTICS_DEMAND_APPS = new Set([
  'posthog', 'google-analytics', 'intercom', 'zendesk', 'freshdesk', 'deep-crm', 'hubspot', 'salesforce', 'attio',
])
const SOFTWARE_SIGNAL_APPS = new Set([
  'sentry', 'github', 'gitlab', 'bitbucket', 'linear', 'jira', 'azure-devops',
  'datadog', 'grafana', 'new-relic', 'pagerduty', 'posthog', 'vercel', 'cloudflare', 't3-code',
])

const matchesCustomKeyword = (text: string, words: readonly string[]): boolean => {
  const lower = text.trim().toLowerCase()
  return words.some((word) => lower.includes(word))
}

const isSentryWebhookConfig = (config: unknown): boolean => {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return false
  const rec = config as Record<string, unknown>
  if (typeof rec.source === 'string' && rec.source.trim().toLowerCase() === 'sentry') return true
  if (typeof rec.webhookSource === 'string' && rec.webhookSource.trim().toLowerCase() === 'sentry') return true
  if (rec.sentry && typeof rec.sentry === 'object') return true
  return false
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
  activeTaskCount: number
  hasBugTaskType: boolean
  hasSentryTrigger: boolean
  hasVerifiedRepoTrigger: boolean
  connectedApps: ReadonlyArray<{ name: string; label: string; projectScoped: boolean }>
  hasProjectComputer: boolean
  hasDevThread: boolean
  hasDevelopmentDoc: boolean
  hasActiveClientsEndpoint: boolean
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
): ProjectQualityReadiness => {
  const dismissed = new Set<ProjectQualityCheckId>(preferences.dismissed)
  const bugSources: string[] = []
  const crashSources: string[] = []
  const monitoringSources: string[] = []
  const analyticsSources: string[] = []
  let hasSoftwareApp = false

  for (const provider of signals.boardSourceProviders) bugSources.push(provider)
  if (signals.hasBugTaskType || signals.activeTaskCount > 0) bugSources.push('Nessie Board')
  if (signals.hasSentryTrigger) crashSources.push('Sentry Webhook')
  if (signals.hasActiveClientsEndpoint) analyticsSources.push('Clients')

  for (const app of signals.connectedApps) {
    const slug = app.name.trim().toLowerCase()
    const label = app.label.trim() || app.name.trim()
    const combined = `${slug} ${label}`
    if (app.projectScoped && SOFTWARE_SIGNAL_APPS.has(slug)) hasSoftwareApp = true
    if (ISSUE_TRACKER_APPS.has(slug)) bugSources.push(label)
    if (CRASH_APPS.has(slug) || matchesCustomKeyword(combined, ['sentry', 'bugsnag', 'rollbar', 'crashlytics'])) {
      crashSources.push(label)
    }
    if (
      MONITORING_APPS.has(slug)
      || matchesCustomKeyword(combined, ['datadog', 'grafana', 'new relic', 'pagerduty', 'uptime', 'prometheus'])
    ) {
      monitoringSources.push(label)
    }
    if (
      ANALYTICS_DEMAND_APPS.has(slug)
      || matchesCustomKeyword(combined, ['posthog', 'analytics', 'intercom', 'zendesk', 'freshdesk'])
    ) {
      analyticsSources.push(label)
    }
  }

  const hasSoftwareSignals = Boolean(
    signals.hasProjectComputer
    || signals.hasDevThread
    || signals.hasVerifiedRepoTrigger
    || signals.hasSentryTrigger
    || signals.hasLiveVerificationTarget
    || signals.hasDevelopmentDoc
    || signals.boardSourceProviders.some((p) => SOFTWARE_BOARD_PROVIDERS.has(p.toLowerCase()))
    || hasSoftwareApp,
  )

  const isSoftwareProject = !preferences.hidden && (preferences.enabled || hasSoftwareSignals)

  const detected: Record<ProjectQualityCheckId, string[]> = {
    bug_tracking: uniq(bugSources),
    crash_reporting: uniq(crashSources),
    server_monitoring: uniq(monitoringSources),
    analytics_demand: uniq(analyticsSources),
    live_verification: signals.hasLiveVerificationTarget ? ['Live verification'] : [],
    development_playbook: signals.hasDevelopmentDoc ? ['development.md'] : [],
  }

  const hasSentryAppOnly = crashSources.some((src) => src.toLowerCase() === 'sentry') && !signals.hasSentryTrigger
  const actionHrefById: Record<ProjectQualityCheckId, string> = {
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
    ? checks.filter((item) => item.status === 'missing').length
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
  })
}

export const readProjectQualityReadiness = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string | null | undefined
    projectId: string
    userId?: string | null
    liveVerificationTarget: unknown
    canManage: boolean
  },
): Promise<ProjectQualityReadiness> => {
  const { organizationId, teamId, projectId, canManage } = input
  const settingKey = projectQualitySettingKey(projectId)
  const hasTeam = isSelectedTeam(teamId)

  const [
    settingRow,
    boardSources,
    activeTaskCount,
    bugTaskType,
    webhookTriggers,
    mcpInstances,
    projectComputerCount,
    devThreadCount,
    devDocCount,
    activeClientsCount,
    dashboardSignals,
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
      where: { organizationId, projectId, archivedAt: null },
    }),
    prisma.taskType.findFirst({
      where: {
        organizationId,
        projectId,
        OR: [{ systemNameKey: 'bug' }, { normalizedName: 'bug' }],
      },
      select: { id: true },
    }),
    prisma.agentTrigger.findMany({
      where: {
        type: 'webhook',
        scopeProjectId: projectId,
        enabled: true,
        retiredAt: null,
        agent: { organizationId, deletedAt: null },
      },
      select: { config: true },
      take: 50,
    }),
    prisma.mcpServerInstance.findMany({
      where: {
        organizationId,
        lifecycleState: 'active',
        OR: [
          { scopeType: 'project', scopeId: projectId },
          { audienceProjectIds: { has: projectId } },
          ...(hasTeam
            ? [
              { scopeType: 'team' as const, scopeId: teamId },
              { audienceTeamId: teamId, audienceAllProjects: true },
            ]
            : []),
        ],
      },
      select: {
        scopeType: true,
        scopeId: true,
        audienceProjectIds: true,
        catalogEntry: { select: { name: true, label: true } },
      },
      take: 80,
    }),
    prisma.executorProjectAccess.count({
      where: {
        projectId,
        executor: {
          organizationId,
          removedAt: null,
          status: { notIn: ['revoked', 'pending_pairing'] },
        },
      },
    }),
    hasTeam
      ? prisma.devThreadLink.count({ where: { organizationId, teamId, projectId } })
      : Promise.resolve(0),
    prisma.knowledgePage.count({
      where: {
        organizationId,
        projectId,
        deletedAt: null,
        publishedVersionId: { not: null },
        visibility: { not: 'private' },
        title: { in: ['development.md', 'developer.md'], mode: 'insensitive' },
        space: { visibility: { not: 'private' } },
      },
    }),
    hasTeam
      ? prisma.commsEndpoint.count({
        where: { organizationId, teamId, status: { not: 'disconnected' } },
      })
      : Promise.resolve(0),
    readProjectDashboardSignals(prisma, {
      organizationId,
      teamId,
      projectId,
      userId: input.userId,
    }),
  ])

  let hasSentryTrigger = false
  let hasVerifiedRepoTrigger = false
  for (const trigger of webhookTriggers) {
    if (isSentryWebhookConfig(trigger.config)) hasSentryTrigger = true
    const repo = readRepositorySource(trigger.config)
    if (repo && repositoryVerified(repo)) hasVerifiedRepoTrigger = true
  }

  const connectedApps = mcpInstances.map((instance) => ({
    name: instance.catalogEntry.name,
    label: instance.catalogEntry.label,
    projectScoped:
      (instance.scopeType === 'project' && instance.scopeId === projectId)
      || instance.audienceProjectIds.includes(projectId),
  }))

  return evaluateProjectQualityReadiness(
    {
      projectId,
      hasLiveVerificationTarget: Boolean(input.liveVerificationTarget),
      boardSourceProviders: boardSources.map((source) => source.provider),
      activeTaskCount,
      hasBugTaskType: Boolean(bugTaskType),
      hasSentryTrigger,
      hasVerifiedRepoTrigger,
      connectedApps,
      hasProjectComputer: projectComputerCount > 0,
      hasDevThread: devThreadCount > 0,
      hasDevelopmentDoc: devDocCount > 0,
      hasActiveClientsEndpoint: activeClientsCount > 0,
    },
    parsePreferences(settingRow?.value),
    canManage,
    dashboardSignals,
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
  const existing = await prisma.scopedSetting.findFirst({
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
    await prisma.scopedSetting.update({
      where: { id: existing.id },
      data: { value: next, updatedByUserId: input.updatedByUserId },
    })
  } else {
    await prisma.scopedSetting.create({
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
}
