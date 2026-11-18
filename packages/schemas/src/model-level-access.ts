import { z } from 'zod'

import { AGENT_MODEL_TIERS, AgentModelTierSchema, type AgentModelTier } from './agent-model-tiers.js'

/**
 * Who may choose each model level for an agent: Everyone, Admins only, or No
 * one. The organisation sets it per level (default Everyone); a team may make
 * a level stricter, never looser; the organisation's "Require these settings
 * for every team" switch (the lock on its residency row) makes every team use
 * the organisation's values. The value in force is the stricter of the two.
 *
 * Admins are the organisation's owners and admins and the owners and admins of
 * the agent's team. It governs choosing a level, never who may use an agent;
 * an agent already on a level keeps it, and one on a No one level runs on the
 * nearest offered level until it is offered again.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */
export const MODEL_LEVEL_ACCESS = ['everyone', 'admins', 'no_one'] as const
export const ModelLevelAccessSchema = z.enum(MODEL_LEVEL_ACCESS)
export type ModelLevelAccess = z.infer<typeof ModelLevelAccessSchema>

/** The one scoped-setting key (organisation → team), a partial map of tier to access. */
export const MODEL_LEVEL_ACCESS_SETTING_KEY = 'inference.levelAccess'

export const ModelLevelAccessMapSchema = z.record(AgentModelTierSchema, ModelLevelAccessSchema)
export type ModelLevelAccessMap = z.infer<typeof ModelLevelAccessMapSchema>
export type ResolvedModelLevelAccess = Record<AgentModelTier, ModelLevelAccess>

const rank = (access: ModelLevelAccess): number => MODEL_LEVEL_ACCESS.indexOf(access)

/** The stricter of two values. */
export const stricterLevelAccess = (left: ModelLevelAccess, right: ModelLevelAccess): ModelLevelAccess =>
  rank(left) >= rank(right) ? left : right

/** A stored value as a map; anything that does not parse is "chosen nothing". */
export const parseModelLevelAccessMap = (value: unknown): ModelLevelAccessMap => {
  const parsed = ModelLevelAccessMapSchema.safeParse(value)
  return parsed.success ? parsed.data : {}
}

/**
 * Every tier's value in force: the organisation's, made stricter by the team's
 * unless the organisation requires its own.
 */
export const effectiveLevelAccess = (input: {
  organisation: ModelLevelAccessMap
  team: ModelLevelAccessMap | null
  required: boolean
}): ResolvedModelLevelAccess => Object.fromEntries(AGENT_MODEL_TIERS.map((tier) => {
  const organisation = input.organisation[tier] ?? 'everyone'
  const team = input.required ? undefined : input.team?.[tier]
  return [tier, team ? stricterLevelAccess(organisation, team) : organisation]
})) as ResolvedModelLevelAccess

/** Whether a person may choose a level with this access. */
export const mayChooseLevel = (access: ModelLevelAccess, isAdmin: boolean): boolean =>
  access === 'everyone' || (access === 'admins' && isAdmin)

export const MODEL_LEVEL_ACCESS_ERROR_CODES = {
  /** A team may only make a level stricter than its organisation. */
  LOOSER_THAN_ORGANISATION: 'MODEL_LEVEL_ACCESS_LOOSER_THAN_ORGANISATION',
  /** At least one level must stay open to someone. */
  LAST_LEVEL: 'MODEL_LEVEL_ACCESS_LAST_LEVEL',
} as const
