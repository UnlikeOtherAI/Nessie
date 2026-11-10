import type { AgentEffort } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { resolveRunOrganisationModel, type OrganisationModelTarget } from './organisation-model.js'

// Utility model (spec §8).
//
// Compaction notes, checkpoint notes and bounded document analysis do not need
// the run's headline model. On the organisation's models they run on the Low
// tier of the run's team, resolved through the same plan and residency as the
// headline model, so a helper can never reach a host the residency excludes.
// A run on a person's own model has no utility model: every helper call stays
// on that model and its purse. Resolved once per execution.

export type UtilityModel = { effort: AgentEffort; model: string; provider: string }

/**
 * The Low tier for this run's team, or null when the residency has no model —
 * the helper then runs on the run's own model. An assigned tier runs at its
 * own effort; the deployment's model at the run's.
 */
export const resolveUtilityModel = async (
  prisma: Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>,
  context: OrganisationModelTarget & { agent: { effort: AgentEffort } },
): Promise<UtilityModel | null> => {
  const resolution = await resolveRunOrganisationModel(prisma, context, 'low')
  if (resolution.kind === 'unavailable') return null
  return {
    effort: resolution.kind === 'assigned' ? resolution.effort : context.agent.effort,
    model: resolution.model,
    provider: resolution.provider,
  }
}
