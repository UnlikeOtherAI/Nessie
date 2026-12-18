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

import { hasDevTicketLaunchTool } from '../dev-thread-authority.js'

/**
 * True ONLY when a non-PA agent is doing ticket work with `dev_thread_start`
 * resolved in the run's toolset — reusing the exact runtime predicate used by
 * `dev-ticket-recovery.ts` and `dev-machine-tools.ts`.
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
}): boolean => {
  if (
    input.agentKind === 'personal_assistant'
    || !input.ticketWorkRun
    || input.isHandoffTurn
    || input.clientsReply
    || input.confined
    || input.emailTriggerReply
    || input.sentryTriage
  ) {
    return false
  }
  return hasDevTicketLaunchTool(input.resolvedToolIds)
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
