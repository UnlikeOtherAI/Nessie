import type { PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import {
  AGENT_MODEL_TIERS,
  DEFAULT_AGENT_MODEL_TIER,
  effectiveLevelAccess,
  isAdminRole,
  isHostAllowedForResidency,
  MODEL_LEVEL_ACCESS,
  MODEL_LEVEL_ACCESS_ERROR_CODES,
  MODEL_LEVEL_ACCESS_SETTING_KEY,
  type AgentModelTier,
  type AuthorizedActionContext,
  type ModelLevelAccess,
  type ModelLevelAccessMap,
  type ModelResidency,
  type ModelResidencyScope,
  type ModelTierPlan,
  type ResolvedModelLevelAccess,
} from '@nessie/schemas'

import { effectiveModelResidency, ModelResidencyError, requiredByOrganisationError } from './model-residency.js'
import {
  readInferenceScopeRows,
  upsertInferenceScopeRow,
  withModelResidencyLock,
  type InferenceScopeRows,
  type ModelResidencyTarget,
} from './model-residency-store.js'
import { readModelTierPlan } from './model-tier-plan.js'

/**
 * Who may choose each level for an agent: Everyone, Admins only or No one
 * (`inference.levelAccess`, a partial map of tier to access per scope).
 *
 * The organisation sets a value per level, Everyone by default. While its
 * "Require these settings for every team" switch is off a team may make a
 * level stricter, never looser; the value in force is the stricter of the
 * two. While it is on every team uses the organisation's values.
 *
 * It governs choosing a level for an agent (`assertAgentModelSelection`) and
 * which levels are offered: a No one level is not offered, and an agent on
 * one runs on the nearest offered level until it is offered again. It does
 * not govern who may use an agent, nor what a run picks for itself (the
 * utility model, a team's translation).
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

/** Each level's access in force for these rows. Pure. */
export const levelAccessOf = (rows: InferenceScopeRows): ResolvedModelLevelAccess => effectiveLevelAccess({
  organisation: rows.organisation.levelAccess,
  required: rows.organisation.required,
  team: rows.team?.levelAccess ?? null,
})

/** Each level's access in force for a team (or the organisation, with no team). */
export const resolveModelLevelAccess = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  target: ModelResidencyTarget,
): Promise<ResolvedModelLevelAccess> => levelAccessOf(await readInferenceScopeRows(prisma, target))

/** Whether a team's levels are stricter than its organisation's anywhere. Pure. */
export const isStricterThanOrganisation = (
  organisation: ModelLevelAccessMap,
  team: ModelLevelAccessMap,
): boolean => AGENT_MODEL_TIERS.some((tier) => {
  const own = team[tier]
  return own !== undefined
    && MODEL_LEVEL_ACCESS.indexOf(own) > MODEL_LEVEL_ACCESS.indexOf(organisation[tier] ?? 'everyone')
})

/**
 * Admins, for choosing a level: the organisation's owners and admins and the
 * owners and admins of the agent's team — the team role the codebase already
 * reads for a direct message's managers. A platform super user is not one by
 * that flag alone.
 *
 * Bound organisations consume the actor's process-local admission receipt and
 * use its UOA roles, never captured role fields or local membership copies.
 * Local membership rows answer only for an install without an IdP.
 */
export const isModelLevelAdmin = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string | null
    userId: string | null
    isOrganizationAdmin?: boolean
    sourceActor?: AuthorizedActionContext | undefined
  },
): Promise<boolean> => {
  if (!input.userId) return false
  const organization = await prisma.organization.findUnique({
    select: { externalOrgId: true }, where: { id: input.organizationId },
  })
  if (!organization) return false
  if (organization.externalOrgId) {
    const actor = input.sourceActor
    if (actor?.actor.actorType !== 'user' || actor.actor.actorId !== input.userId
      || actor.tenant.organizationId !== input.organizationId
      || actor.actionContext.uoaIdentity?.organizationId !== organization.externalOrgId) return false
    const decision = await consumeActorHumanAuthority(prisma, actor)
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || decision.entitlements.organizationId !== input.organizationId
      || decision.entitlements.userId !== input.userId) return false
    const entitlements = decision.entitlements
    if (isAdminRole(entitlements.organizationRole)) return true
    if (!input.teamId) return false
    const team = await prisma.team.findFirst({
      select: { externalTeamId: true },
      where: { id: input.teamId, externalOrgId: organization.externalOrgId, externalTeamId: { not: null } },
    })
    return entitlements.teamIds.includes(input.teamId)
      && !!team?.externalTeamId && isAdminRole(entitlements.teamRoles[team.externalTeamId])
  }
  const organisationAdmin = input.isOrganizationAdmin ?? isAdminRole((await prisma.organizationMember.findFirst({
    select: { role: true },
    where: { deactivatedAt: null, organizationId: input.organizationId, userId: input.userId },
  }))?.role)
  if (organisationAdmin) return true
  if (!input.teamId) return false
  const member = await prisma.teamMember.findFirst({
    select: { role: true },
    where: { teamId: input.teamId, userId: input.userId },
  })
  return isAdminRole(member?.role)
}

/**
 * The levels a place offers by the plan: its ladder, or the one Medium level
 * the deployment's model is offered as when it has none. What the last-level
 * guard keeps open.
 */
export const plannedTiersOf = (
  ladder: ModelTierPlan['ladders'][keyof ModelTierPlan['ladders']],
  residency: ModelResidency,
): AgentModelTier[] => ladder.length > 0
  ? ladder.filter((assignment) => isHostAllowedForResidency(residency, assignment.provider))
    .map((assignment) => assignment.tier)
  : [DEFAULT_AGENT_MODEL_TIER]

const withTier = (map: ModelLevelAccessMap, tier: AgentModelTier, access: ModelLevelAccess | null) => {
  const next: ModelLevelAccessMap = { ...map }
  if (access === null) Reflect.deleteProperty(next, tier)
  else next[tier] = access
  return next
}

/**
 * Write one level's access at the organisation, or a team's own stricter
 * value (`access: null` clears it: the team follows the organisation; at the
 * organisation null is Everyone). Authorization is the caller's.
 *
 * Refusals: a team write while the switch is on (`SETTING_LOCKED_ABOVE`); a
 * team value looser than its organisation's
 * (`MODEL_LEVEL_ACCESS_LOOSER_THAN_ORGANISATION`); a write that would leave no
 * level the place offers open to anyone (`MODEL_LEVEL_ACCESS_LAST_LEVEL`),
 * judged for the organisation's place at the organisation and for the team's
 * place at a team.
 */
export const writeModelLevelAccess = async (
  prisma: PrismaClient,
  input: {
    access: ModelLevelAccess | null
    organizationId: string
    scope: ModelResidencyScope
    teamId: string | null
    tier: AgentModelTier
    updatedByUserId: string
  },
): Promise<void> => {
  const teamId = input.scope === 'team' ? input.teamId : null
  if (input.scope === 'team' && !teamId) {
    throw new ModelResidencyError('VALIDATION_ERROR', 'A team setting needs a team.')
  }
  await withModelResidencyLock(prisma, input.organizationId, async (tx) => {
    const [rows, plan] = await Promise.all([
      readInferenceScopeRows(tx, { organizationId: input.organizationId, teamId }),
      readModelTierPlan(tx),
    ])
    if (input.scope === 'team' && rows.organisation.required) throw requiredByOrganisationError()
    const organisationValue = rows.organisation.levelAccess[input.tier] ?? 'everyone'
    if (input.scope === 'team' && input.access !== null
      && MODEL_LEVEL_ACCESS.indexOf(input.access) < MODEL_LEVEL_ACCESS.indexOf(organisationValue)) {
      throw new ModelResidencyError(
        MODEL_LEVEL_ACCESS_ERROR_CODES.LOOSER_THAN_ORGANISATION,
        'A team can make a level stricter than its organisation, never looser.',
      )
    }
    const own = input.scope === 'team' ? rows.team?.levelAccess ?? {} : rows.organisation.levelAccess
    const ownAccess = input.scope === 'organization' && input.access === 'everyone' ? null : input.access
    const next = withTier(own, input.tier, ownAccess)
    const after: InferenceScopeRows = input.scope === 'team'
      ? {
        organisation: { ...rows.organisation, required: false },
        team: { levelAccess: next, residency: rows.team?.residency ?? null },
      }
      : { organisation: { ...rows.organisation, levelAccess: next, required: false }, team: null }
    const access = levelAccessOf(after)
    const place = effectiveModelResidency(after).residency
    if (!plannedTiersOf(plan.value.ladders[place], place).some((tier) => access[tier] !== 'no_one')) {
      throw new ModelResidencyError(
        MODEL_LEVEL_ACCESS_ERROR_CODES.LAST_LEVEL,
        'At least one level must stay available.',
      )
    }
    await upsertInferenceScopeRow(tx, {
      key: MODEL_LEVEL_ACCESS_SETTING_KEY,
      locked: input.scope === 'organization' ? rows.organisation.required : false,
      organizationId: input.organizationId,
      scope: input.scope,
      teamId,
      updatedByUserId: input.updatedByUserId,
      value: Object.keys(next).length > 0 ? next : null,
    })
  })
}
