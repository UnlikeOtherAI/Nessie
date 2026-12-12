import { loadConfig } from '@nessie/config'
import type { AgentEffort } from '@nessie/schemas'
import { resolveOrganisationModel } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { CONTEXT_ESTIMATE_SAFETY_FACTOR } from '../context-window.js'

// Utility model (spec §8).
//
// Compaction notes, checkpoint notes, tool auto-review, bounded document
// analysis and the worker's own judges (contact names, CRM facts, record
// watches, memory extraction) do not need a headline model. On the
// organisation's models they run on the Low tier of the team the work is for,
// resolved through the same installation plan and place as every run, so a
// helper can never reach a host the place excludes; who may choose a level
// does not govern it. A run on a person's
// own model has no utility model: every helper call stays on that model and
// its purse.

export type UtilityModel = { effort: AgentEffort; model: string; provider: string }

export type UtilityModelTarget = {
  organizationId: string
  /** The team the work is for; null answers to the organisation's residency. */
  teamId: string | null
}

const deploymentModelConfig = loadConfig().model

/**
 * The Low tier for this team, or null when its residency has no model — the
 * caller then makes no call (a run's helper falls to the run's own admitted
 * model). An assigned tier runs at its own effort; the deployment's model at
 * `deploymentEffort`, the effort the caller asks for where no tier names one.
 */
export const resolveUtilityModel = async (
  prisma: Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>,
  target: UtilityModelTarget,
  deploymentEffort: AgentEffort,
): Promise<UtilityModel | null> => {
  // Who may choose a level governs agents, not what a run picks for itself.
  const resolution = await resolveOrganisationModel(prisma, {
    ...target, config: deploymentModelConfig, levelAccess: 'ignore', tier: 'low',
  })
  if (resolution.kind === 'unavailable') return null
  return {
    effort: resolution.kind === 'assigned' ? resolution.effort : deploymentEffort,
    model: resolution.model,
    provider: resolution.provider,
  }
}

/** Room a condensation's note keeps for its own answer on the utility model. */
export const NOTE_OUTPUT_RESERVE_TOKENS = 4_000

/**
 * What a condensation's note prompt may hold: the utility model's window,
 * discounted for the character estimate, less the note's answer. A 1.05M-token
 * run condenses through a far smaller utility model; the note then summarises
 * the newest steps that fit (`context-compaction.ts`).
 */
export const noteInputBound = (windowTokens: number | undefined): { noteInputTokens?: number } =>
  windowTokens && windowTokens > 0 ? { noteInputTokens: Math.max(1,
    Math.floor(windowTokens * CONTEXT_ESTIMATE_SAFETY_FACTOR) - NOTE_OUTPUT_RESERVE_TOKENS) } : {}
