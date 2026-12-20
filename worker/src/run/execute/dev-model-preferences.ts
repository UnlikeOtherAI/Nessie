import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import { executorInSelectedTeamWhere } from '@nessie/executor-manage'
import {
  ExecutorCodingModelCatalogSchema,
  ExecutorLocalMcpReportSchema,
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
} from '@nessie/schemas'
import {
  aggregateCatalogModels,
  applyDevModelDefaultsUpgrade,
  cleanDevModelPreferenceText,
  compileDevFleetCatalogSummary,
  compileDevModelPreferencesPrompt,
  createDefaultStoredDevModelPreferences,
  DEV_MODEL_CATALOG_SETTING_KEY,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
  DevModelSourceModelSchema,
  inferDevModelVendor,
  isAliasModelSlug,
  sortEffortTokens,
  StoredDevModelCatalogSchema,
  StoredDevModelPreferencesSchema,
  type DevModelDiscoverySource,
  type DevModelSourceModel,
} from '@nessie/schemas/dev-model-preferences'

import { hasDevTicketLaunchTool } from '../dev-thread-authority.js'

/**
 * True when a non-PA agent is either:
 * 1. Doing ticket work with `dev_thread_start` resolved in the run's toolset, or
 * 2. In an interactive engineering/planning run (`engineeringPlanning: true`)
 *    with `dev_t3_readiness` or `dev_thread_start` resolved, so the CTO knows
 *    which models & providers exist across this company's fleet during planning.
 */
export const shouldInjectDevModelPreferences = (input: {
  agentKind?: string | null
  ticketWorkRun: boolean
  resolvedToolIds: ReadonlySet<string>
  isHandoffTurn: boolean
  clientsReply: boolean
  confined: boolean
  emailTriggerReply: boolean
  sentryTriage: boolean
  engineeringPlanning?: boolean
}): boolean => {
  if (
    input.agentKind === 'personal_assistant'
    || input.isHandoffTurn
    || input.clientsReply
    || input.confined
    || input.emailTriggerReply
    || input.sentryTriage
  ) {
    return false
  }
  if (input.ticketWorkRun) return hasDevTicketLaunchTool(input.resolvedToolIds)
  if (!input.engineeringPlanning) return false
  return input.resolvedToolIds.has('dev_t3_readiness') || hasDevTicketLaunchTool(input.resolvedToolIds)
}

const loadFallbackFleetSources = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string,
): Promise<{ sources: Record<string, DevModelDiscoverySource>; t3EnvironmentCount: number }> => {
  const sources: Record<string, DevModelDiscoverySource> = {}
  const t3EnvironmentCount = await prisma.devEnvironment.count({
    where: { organizationId, teamId, instanceId: { not: null } },
  })
  const teamScope = await executorInSelectedTeamWhere(prisma, { organizationId, teamId })
  const executors = await prisma.executor.findMany({
    where: {
      AND: [teamScope],
      organizationId,
      scopeKind: { not: 'private' },
      removedAt: null,
      status: { notIn: ['revoked', 'pending_pairing'] },
    },
    select: { id: true, lastSeenAt: true, localMcp: true },
    orderBy: [{ label: 'asc' }, { id: 'asc' }],
    take: 50,
  })
  const nowIso = new Date().toISOString()
  for (const executor of executors) {
    const report = ExecutorLocalMcpReportSchema.safeParse(executor.localMcp)
    const bridge = report.data?.find(
      (entry) => entry.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME && entry.available,
    )
    const catalog = ExecutorCodingModelCatalogSchema.safeParse(bridge?.codingModelCatalog).data
    if (!catalog) continue
    const checkedAt = catalog.checkedAt || executor.lastSeenAt?.toISOString() || nowIso
    for (const providerKey of ['claude', 'codex'] as const) {
      const provider = catalog.providers[providerKey]
      if (!provider || provider.status !== 'listed') continue
      const models: Record<string, DevModelSourceModel> = {}
      for (const model of provider.models) {
        if (model.selectable === false) continue
        const slug = cleanDevModelPreferenceText(model.id)
        if (!slug) continue
        const efforts = sortEffortTokens(
          (model.efforts ?? []).filter((e) => e.selectable !== false).map((e) => e.level),
        )
        const parsed = DevModelSourceModelSchema.safeParse({
          slug,
          displayName: cleanDevModelPreferenceText(model.displayName || slug) || slug,
          vendor: inferDevModelVendor(slug, providerKey),
          kind: isAliasModelSlug(slug, model.resolvedModel ? model.resolvedModel !== model.id : null)
            ? 'alias' : 'live',
          efforts,
        })
        if (parsed.success) models[parsed.data.slug] = parsed.data
      }
      if (Object.keys(models).length === 0) continue
      const sourceId = `exec-cli:${executor.id}:${providerKey}`
      sources[sourceId] = {
        sourceId,
        sourceKind: 'executor_cli',
        computerId: `exec:${executor.id}`,
        checkedAt,
        models,
      }
    }
  }
  return { sources, t3EnvironmentCount }
}

/**
 * Loads the selected team's stable Dev model & effort preference prompt (for
 * the cached system anchor) separately from the volatile observed fleet summary
 * (which rides behind the prompt clock on interactive planning turns only).
 * Corrupt stored preferences skip the preference table without dropping the
 * volatile fleet summary.
 */
export const loadDevModelPreferencesAndFleet = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string | null | undefined
    includeFleetCatalog?: boolean
    onError?: (message: string, details?: unknown) => void
  },
): Promise<{ preferencesPrompt: string | null; fleetSummary: string | null }> => {
  const logWarn = input.onError ?? ((message, details) => {
    console.warn(`[dev-model-preferences] ${message}`, details)
  })
  if (!isSelectedTeam(input.teamId)) return { preferencesPrompt: null, fleetSummary: null }
  try {
    const rows = await prisma.scopedSetting.findMany({
      where: {
        organizationId: input.organizationId,
        scope: 'team',
        teamId: input.teamId,
        key: { in: [DEV_MODEL_PREFERENCES_SETTING_KEY, DEV_MODEL_CATALOG_SETTING_KEY] },
      },
      select: { key: true, value: true },
    })
    const prefsRow = rows.find((r) => r.key === DEV_MODEL_PREFERENCES_SETTING_KEY)
    const catalogRow = rows.find((r) => r.key === DEV_MODEL_CATALOG_SETTING_KEY)

    let stored: ReturnType<typeof createDefaultStoredDevModelPreferences> | null =
      createDefaultStoredDevModelPreferences()
    if (prefsRow) {
      const parsed = StoredDevModelPreferencesSchema.safeParse(prefsRow.value)
      if (!parsed.success) {
        logWarn('Stored Dev model preferences failed validation; skipping preferences table.', {
          organizationId: input.organizationId,
          teamId: input.teamId,
        })
        stored = null
      } else {
        stored = parsed.data
      }
    }

    let catalogSources: Record<string, DevModelDiscoverySource> = {}
    if (catalogRow) {
      const parsedCatalog = StoredDevModelCatalogSchema.safeParse(catalogRow.value)
      if (parsedCatalog.success) {
        catalogSources = parsedCatalog.data.sources
      } else {
        logWarn('Stored Dev model catalog failed validation; compiling without catalog evidence.', {
          organizationId: input.organizationId,
          teamId: input.teamId,
        })
      }
    }

    const storedCatalogSources = catalogSources
    let fleetSources = catalogSources
    let t3EnvironmentCount: number | undefined
    if (input.includeFleetCatalog && Object.keys(catalogSources).length === 0) {
      const fallback = await loadFallbackFleetSources(prisma, input.organizationId, input.teamId)
      fleetSources = fallback.sources
      t3EnvironmentCount = fallback.t3EnvironmentCount
    } else if (input.includeFleetCatalog) {
      t3EnvironmentCount = await prisma.devEnvironment.count({
        where: { organizationId: input.organizationId, teamId: input.teamId, instanceId: { not: null } },
      })
    }

    // Keep the cached system preference prompt strictly derived from stored
    // DB rows so volatile fallback executor observations never mutate it.
    const { bySlug } = aggregateCatalogModels(storedCatalogSources)
    const upgradedRows = stored ? applyDevModelDefaultsUpgrade(stored).state.rows : []
    const preferencesPrompt = stored
      ? compileDevModelPreferencesPrompt(upgradedRows, bySlug).prompt || null
      : null
    const fleetSummary = input.includeFleetCatalog
      ? compileDevFleetCatalogSummary(fleetSources, upgradedRows, { t3EnvironmentCount })
      : null
    return { preferencesPrompt, fleetSummary }
  } catch (error) {
    logWarn('Failed to load Dev model preferences; continuing run without preference injection.', {
      organizationId: input.organizationId,
      teamId: input.teamId,
      error: error instanceof Error ? error.message : String(error),
    })
    return { preferencesPrompt: null, fleetSummary: null }
  }
}

export const loadDevModelPreferencesPrompt = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string | null | undefined
    includeFleetCatalog?: boolean
    onError?: (message: string, details?: unknown) => void
  },
): Promise<string | null> => {
  const { preferencesPrompt, fleetSummary } = await loadDevModelPreferencesAndFleet(prisma, input)
  if (!fleetSummary) return preferencesPrompt
  return preferencesPrompt ? `${preferencesPrompt.trimEnd()}\n\n${fleetSummary}` : fleetSummary
}
