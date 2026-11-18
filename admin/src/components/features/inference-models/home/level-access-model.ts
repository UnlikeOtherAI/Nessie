import {
  AGENT_MODEL_TIERS,
  effectiveLevelAccess,
  MODEL_LEVEL_ACCESS,
  resolveModelTierAssignment,
  stricterLevelAccess,
  type AgentModelTier,
  type ModelLevelAccess,
  type ModelResidencySettings,
  type ModelTierOffer,
  type ResolvedModelLevelAccess,
} from '@nessie/schemas'

import type { ModelsLevel } from './models-home-model'

/**
 * Who may choose each level, as Admin › AI models edits it: the
 * organisation's value per level, a team's stricter one, and what a change
 * would do. Pure, so the options, the confirm's counts and the last-level
 * rule are tested without React.
 *
 * docs/standards/inference-model-availability.md.
 */

/** A team's select: the organisation's value, or one of its own. */
export type TeamAccessChoice = ModelLevelAccess | 'follow'

const rank = (access: ModelLevelAccess): number => MODEL_LEVEL_ACCESS.indexOf(access)

/** One level's value in a map the read returns; a level it leaves out is open to everyone. */
export const accessOf = (map: Partial<Record<AgentModelTier, ModelLevelAccess>> | undefined, tier: AgentModelTier):
  ModelLevelAccess => map?.[tier] ?? 'everyone'

/** A team's options: "Same as the organisation", then only what is stricter than it. */
export const teamAccessChoices = (organisation: ModelLevelAccess): TeamAccessChoice[] => [
  'follow',
  ...MODEL_LEVEL_ACCESS.filter((access) => rank(access) > rank(organisation)),
]

/** The team's select value now: its own stricter value, else following the organisation. */
export const teamAccessChoiceOf = (settings: ModelResidencySettings, tier: AgentModelTier): TeamAccessChoice => {
  const own = settings.team?.levelAccess[tier]
  const organisation = accessOf(settings.organisation.levelAccess, tier)
  return own && rank(own) > rank(organisation) ? own : 'follow'
}

/** A change to one level's access, at the organisation or the working team. */
export type AccessChange = { access: ModelLevelAccess | null; level: ModelsLevel; tier: AgentModelTier }

/** Every level's access in force where the change lands, once it is made. */
export const accessAfter = (settings: ModelResidencySettings, change: AccessChange): ResolvedModelLevelAccess => {
  const organisation = { ...settings.organisation.levelAccess }
  const team = { ...settings.team?.levelAccess }
  if (change.level === 'organisation' && change.access) organisation[change.tier] = change.access
  if (change.level === 'team') {
    if (change.access) team[change.tier] = change.access
    else delete team[change.tier]
  }
  if (change.level === 'organisation' && !settings.team) {
    return effectiveLevelAccess({ organisation, required: true, team: null })
  }
  return effectiveLevelAccess({ organisation, required: settings.organisation.required, team })
}

/**
 * Whether a change would leave no level open to anybody. At the organisation
 * that is the organisation's own values; at a team, the values in force there.
 */
export const leavesNoLevel = (settings: ModelResidencySettings, change: AccessChange): boolean => {
  const organisationOnly = change.level === 'organisation'
    ? effectiveLevelAccess({
      organisation: {
        ...settings.organisation.levelAccess,
        ...(change.access ? { [change.tier]: change.access } : {}),
      },
      required: true,
      team: null,
    })
    : null
  const after = organisationOnly ?? accessAfter(settings, change)
  return AGENT_MODEL_TIERS.every((tier) => after[tier] === 'no_one')
}

/** How many agents a change to No one moves: the organisation's for its select, the team's for the team's. */
export const agentsMoved = (settings: ModelResidencySettings, change: AccessChange): number =>
  (change.level === 'organisation'
    ? settings.impact?.agentsOnLevel[change.tier]
    : settings.teamAgentsOnLevel?.[change.tier]) ?? 0

/**
 * The level the agents on a level that is no longer offered run on: the
 * nearest offered level below, else the lowest above — the resolver's own
 * rule — among the levels still open in `ladder`.
 */
export const fallbackLevel = (
  ladder: readonly ModelTierOffer[],
  access: ResolvedModelLevelAccess,
  tier: AgentModelTier,
): AgentModelTier | null =>
  resolveModelTierAssignment(
    ladder.filter((offer) => offer.tier !== tier && access[offer.tier] !== 'no_one'),
    tier,
  )?.tier ?? null

/** Whether a change asks first: it is to No one and agents are on the level. */
export const accessChangeNeedsConfirm = (settings: ModelResidencySettings, change: AccessChange): boolean => {
  const organisation = accessOf(settings.organisation.levelAccess, change.tier)
  const before = change.level === 'organisation' ? organisation : accessOf(settings.team?.effectiveLevelAccess, change.tier)
  const after = change.level === 'organisation'
    ? change.access
    : change.access ? stricterLevelAccess(organisation, change.access) : null
  return after === 'no_one' && before !== 'no_one' && agentsMoved(settings, change) > 0
}
