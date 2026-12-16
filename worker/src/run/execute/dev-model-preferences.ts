import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import {
  applyDevModelDefaultsUpgrade,
  compileDevModelPreferencesPrompt,
  createDefaultStoredDevModelPreferences,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
  StoredDevModelPreferencesSchema,
} from '@nessie/schemas/dev-model-preferences'

import type { ExecutorReachFacts } from './executor-reach-facts.js'

const DEV_PREFERENCE_TOOL_IDS: ReadonlySet<string> = new Set([
  'dev_thread_start',
  'dev_t3_readiness',
  'dev_machines',
  'dev_thread_review',
  'coding_session_start',
  'coding_session_list',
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
 * True when this run drives Dev / coding sessions or ticket coding work and
 * should receive the selected team's compiled model & effort preference table.
 */
export const shouldInjectDevModelPreferences = (input: {
  resolvedToolIds: ReadonlySet<string>
  executorHandledNames: Iterable<string>
  hasTicketWork: boolean
  executorReach: ExecutorReachFacts | null | undefined
  isHandoffTurn: boolean
  clientsReply: boolean
  confined: boolean
  emailTriggerReply: boolean
  sentryTriage: boolean
}): boolean => {
  if (
    input.isHandoffTurn
    || input.clientsReply
    || input.confined
    || input.emailTriggerReply
    || input.sentryTriage
  ) {
    return false
  }
  if (input.hasTicketWork) return true
  if (hasCodingExecutorReach(input.executorReach)) return true
  for (const id of DEV_PREFERENCE_TOOL_IDS) {
    if (input.resolvedToolIds.has(id)) return true
  }
  for (const name of input.executorHandledNames) {
    if (name.startsWith('coding_session_') || name.startsWith('t3_session_') || name.startsWith('t3_catalog_')) {
      return true
    }
  }
  return false
}

/**
 * Loads and compiles the selected team's Dev model & effort preference prompt.
 * Strictly team-scoped: a missing or non-selected teamId returns null so no
 * cross-team preference table can ever leak into another team's run.
 */
export const loadDevModelPreferencesPrompt = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string | null | undefined },
): Promise<string | null> => {
  if (!isSelectedTeam(input.teamId)) return null
  const row = await prisma.scopedSetting.findFirst({
    where: {
      organizationId: input.organizationId,
      scope: 'team',
      teamId: input.teamId,
      key: DEV_MODEL_PREFERENCES_SETTING_KEY,
    },
    select: { value: true },
  })
  const parsed = StoredDevModelPreferencesSchema.safeParse(row?.value)
  const stored = parsed.success ? parsed.data : createDefaultStoredDevModelPreferences()
  const { state } = applyDevModelDefaultsUpgrade(stored)
  const compiled = compileDevModelPreferencesPrompt(state.rows, state.lastKnownModels)
  return compiled.prompt || null
}
