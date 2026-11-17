import type { PrismaClient } from '@prisma/client'
import {
  AGENT_MODEL_TIERS,
  MODEL_RESIDENCY_SURCHARGE_PERCENT,
  type AgentModelTier,
  type ModelResidencyScope,
  type ModelResidencySettings,
} from '@nessie/schemas'

import { isStricterThanOrganisation, levelAccessOf } from './model-level-access.js'
import { organisationModelLaneWhere } from './model-lanes.js'
import { effectiveModelResidency, modelOffersByResidency, organisationModelResidency } from './model-residency.js'
import { readInferenceScopeRows, readTeamInferenceRows, type InferenceScopeRows } from './model-residency-store.js'
import type { ModelTierPlanSources } from './model-tier-plan.js'

/**
 * Admin › AI models as one read: the organisation's place, its switch and
 * level access; the working team's own and effective values; what each place
 * offers; and, for the organisation's owners and admins, what turning the
 * switch would move — counts only, never another team's name.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

/** The standing of the person looking, decided by the route. */
export type ModelResidencyViewer = {
  /** An owner or admin of the organisation. */
  organisationAdmin: boolean
  /** An owner or admin of the team being looked at. */
  teamAdmin: boolean
}

type SettingsPrisma = Pick<PrismaClient, 'agent' | 'installationSetting' | 'scopedSetting'>

type TierCounts = Partial<Record<AgentModelTier, number>>

/** Agents on the organisation's models per stored tier, organisation-wide or in one team. */
const agentsOnLevel = async (
  prisma: Pick<PrismaClient, 'agent'>,
  input: { organizationId: string; teamId?: string },
): Promise<TierCounts> => {
  const groups = await prisma.agent.groupBy({
    _count: { _all: true },
    by: ['modelTier'],
    where: {
      ...organisationModelLaneWhere,
      deletedAt: null,
      organizationId: input.organizationId,
      ...(input.teamId ? { teamId: input.teamId } : {}),
    },
  })
  return Object.fromEntries(groups.map((group) => [group.modelTier, group._count._all]))
}

/** What the switch would move, from every team row of the organisation. */
const switchImpact = async (
  prisma: SettingsPrisma,
  organizationId: string,
  rows: InferenceScopeRows,
): Promise<NonNullable<ModelResidencySettings['impact']>> => {
  const [teams, agents] = await Promise.all([
    readTeamInferenceRows(prisma, organizationId),
    agentsOnLevel(prisma, { organizationId }),
  ])
  const organisation = organisationModelResidency(rows)
  let teamsElsewhere = 0
  let teamsStricterLevels = 0
  let teamsWithOwnPlace = 0
  for (const team of teams.values()) {
    if (team.residency !== null) teamsWithOwnPlace += 1
    if (team.residency !== null && team.residency !== organisation) teamsElsewhere += 1
    if (isStricterThanOrganisation(rows.organisation.levelAccess, team.levelAccess)) teamsStricterLevels += 1
  }
  return { agentsOnLevel: agents, teamsElsewhere, teamsStricterLevels, teamsWithOwnPlace }
}

/**
 * The page's settings for one person. `teamId` is the working team, at
 * either scope; null at organisation scope with no team in the session.
 */
export const readModelResidencySettings = async (
  prisma: SettingsPrisma,
  input: ModelTierPlanSources & {
    organizationId: string
    scope: ModelResidencyScope
    teamId: string | null
    viewer: ModelResidencyViewer
  },
): Promise<ModelResidencySettings> => {
  const target = { organizationId: input.organizationId, teamId: input.teamId }
  const [rows, offers, teamAgents] = await Promise.all([
    readInferenceScopeRows(prisma, target),
    modelOffersByResidency(prisma, input),
    input.teamId ? agentsOnLevel(prisma, { organizationId: input.organizationId, teamId: input.teamId }) : null,
  ])
  const organisationAccess = levelAccessOf({ organisation: { ...rows.organisation, required: true }, team: null })
  const place = effectiveModelResidency(rows)
  return {
    canEdit: {
      organisation: input.viewer.organisationAdmin,
      team: input.teamId !== null && !rows.organisation.required
        && (input.viewer.organisationAdmin || input.viewer.teamAdmin),
    },
    impact: input.viewer.organisationAdmin ? await switchImpact(prisma, input.organizationId, rows) : null,
    ladders: offers.ladders,
    organisation: {
      chosen: rows.organisation.residency !== null,
      levelAccess: Object.fromEntries(AGENT_MODEL_TIERS.map((tier) => [tier, organisationAccess[tier]])),
      required: rows.organisation.required,
      value: organisationModelResidency(rows),
    },
    referenceCredits: offers.referenceCredits,
    scope: input.scope,
    surchargePercent: { ...MODEL_RESIDENCY_SURCHARGE_PERCENT },
    team: rows.team
      ? {
        effective: place.residency,
        effectiveLevelAccess: levelAccessOf(rows),
        levelAccess: rows.team.levelAccess,
        source: place.source,
        value: rows.team.residency,
      }
      : null,
    teamAgentsOnLevel: teamAgents,
    teamId: input.teamId,
  }
}
