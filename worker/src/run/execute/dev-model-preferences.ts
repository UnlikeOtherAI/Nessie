import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import {
  aggregateCatalogModels,
  applyDevModelDefaultsUpgrade,
  compileDevModelPreferencesPrompt,
  createDefaultStoredDevModelPreferences,
  DEV_MODEL_CATALOG_SETTING_KEY,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
  StoredDevModelCatalogSchema,
  StoredDevModelPreferencesSchema,
} from '@nessie/schemas/dev-model-preferences'

import type { ExecutorReachFacts } from './executor-reach-facts.js'

// Strictly tools that launch or drive coding sessions (explicitly granted by policy).
// Readiness (`dev_t3_readiness`), capacity reads (`dev_machines`), and read-only listings do NOT qualify.
const DEV_PREFERENCE_TOOL_IDS: ReadonlySet<string> = new Set([
  'dev_thread_start',
  'dev_thread_send',
  'dev_thread_recover',
  'dev_thread_review',
  'dev_thread_coordinate',
  'coding_session_start',
  'coding_session_send',
])

const EXECUTOR_CODING_LAUNCH_TOOLS: ReadonlySet<string> = new Set([
  'coding_session_start',
  'coding_session_send',
])

const hasCodingExecutorReach = (reach: ExecutorReachFacts | null | undefined): boolean => {
  if (!reach) return false
  if (reach.kind === 'bound') return Boolean(reach.codingSessions)
  if (reach.kind === 'machines') {
    return reach.machines.some((entry) => entry.facts.kind === 'bound' && Boolean(entry.facts.codingSessions))
  }
  return false
}

/**
 * True ONLY when this run has explicit CTO / Dev coding-session tools or bound
 * coding-session executor reach. Ordinary ticket work (e.g. Sales/Marketing)
 * or non-coding executor reach never qualifies.
 */
export const shouldInjectDevModelPreferences = (input: {
  agentKind?: string | null
  systemSlug?: string | null
  agentToolPolicy?: Readonly<Record<string, boolean>> | null
  resolvedToolIds: ReadonlySet<string>
  executorHandledNames: Iterable<string>
  executorReach: ExecutorReachFacts | null | undefined
  isHandoffTurn: boolean
  clientsReply: boolean
  confined: boolean
  emailTriggerReply: boolean
  sentryTriage: boolean
}): boolean => {
  if (
    input.agentKind === 'personal_assistant'
    || (input.systemSlug && input.systemSlug !== 'cto')
    || input.isHandoffTurn
    || input.clientsReply
    || input.confined
    || input.emailTriggerReply
    || input.sentryTriage
  ) {
    return false
  }
  if (hasCodingExecutorReach(input.executorReach)) return true
  if (input.agentToolPolicy) {
    for (const id of DEV_PREFERENCE_TOOL_IDS) {
      if (input.resolvedToolIds.has(id) && input.agentToolPolicy[id] === true) return true
    }
  }
  for (const name of input.executorHandledNames) {
    if (EXECUTOR_CODING_LAUNCH_TOOLS.has(name)) {
      return true
    }
  }
  return false
}

/**
 * Loads and compiles the selected team's Dev model & effort preference prompt
 * from the exact persisted rows + persisted catalog evidence.
 * - Strictly team-scoped: missing/non-selected teamId returns null.
 * - Corrupt stored preferences NEVER silently fall back to defaults: logs and skips injection.
 * - DB / read errors NEVER fail a run: logs and returns null.
 */
export const loadDevModelPreferencesPrompt = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string | null | undefined
    onError?: (message: string, details?: unknown) => void
  },
): Promise<string | null> => {
  const logWarn = input.onError ?? ((message, details) => {
    console.warn(`[dev-model-preferences] ${message}`, details)
  })
  if (!isSelectedTeam(input.teamId)) return null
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

    let stored = createDefaultStoredDevModelPreferences()
    if (prefsRow) {
      const parsed = StoredDevModelPreferencesSchema.safeParse(prefsRow.value)
      if (!parsed.success) {
        logWarn('Stored Dev model preferences failed validation; skipping prompt injection.', {
          organizationId: input.organizationId,
          teamId: input.teamId,
        })
        return null
      }
      stored = parsed.data
    }

    let catalogSources: Record<string, never> | ReturnType<typeof StoredDevModelCatalogSchema.parse>['sources'] = {}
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

    const { state } = applyDevModelDefaultsUpgrade(stored)
    const { bySlug } = aggregateCatalogModels(catalogSources)
    const compiled = compileDevModelPreferencesPrompt(state.rows, bySlug)
    return compiled.prompt || null
  } catch (error) {
    logWarn('Failed to load Dev model preferences; continuing run without preference injection.', {
      organizationId: input.organizationId,
      teamId: input.teamId,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}
