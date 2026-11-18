import { z } from 'zod'

import { AgentEffortSchema } from './lifecycle.js'
import { AgentModelTierSchema, ModelResidencySchema } from './model-tier-plan.js'

/**
 * What a run on the organisation's models was resolved to: the tier it asked
 * for, the tier that answered under its team's residency, and whether the
 * deployment's configured model answered instead because the residency has no
 * ladder. Recorded on the run's model snapshot, which a task worker inherits
 * exactly.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */
export const OrganisationModelResolutionRecordSchema = z.object({
  tierRequested: AgentModelTierSchema,
  /** Null when the deployment's configured model answered. */
  tierUsed: AgentModelTierSchema.nullable(),
  /** Existing pins and worker snapshots keep the place recorded before EU+US was removed as a new choice. */
  residency: ModelResidencySchema.or(z.literal('eu_us')),
  deploymentDefault: z.boolean(),
}).strict()
export type OrganisationModelResolutionRecord = z.infer<typeof OrganisationModelResolutionRecordSchema>

/**
 * `Run.organisationModelPin`: the resolution and the exact route and effort it
 * gave, written once when the run is admitted. A retry, a resume and every
 * physical continuation of the same work run on it; a new run resolves again,
 * so a change to the plan or the residency applies from the agent's next run.
 */
export const RunOrganisationModelPinSchema = OrganisationModelResolutionRecordSchema.extend({
  version: z.literal(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  effort: AgentEffortSchema,
}).strict()
export type RunOrganisationModelPin = z.infer<typeof RunOrganisationModelPinSchema>
