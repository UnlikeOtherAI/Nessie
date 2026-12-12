import type { PrismaClient } from '@prisma/client'
import { lockExplanation, SCOPED_SETTING_ERROR_CODES, ScopedSettingError } from '@nessie/runtime'
import {
  DEFAULT_MODEL_RESIDENCY,
  MODEL_LEVEL_ACCESS_SETTING_KEY,
  MODEL_RESIDENCY_ERROR_CODES,
  MODEL_RESIDENCY_SETTING_KEY,
  type ModelResidency,
  type ModelResidencyScope,
  type ModelResidencySource,
} from '@nessie/schemas'

import { composeModelTierOffersByResidency, deploymentDefaultModel } from './model-tier-offers.js'
import { readModelTierPlan, type ModelTierPlanSources } from './model-tier-plan.js'
import { readModelTierCatalogue, readModelTierChoices } from './model-tiers.js'
import {
  readInferenceScopeRows,
  upsertInferenceScopeRow,
  withModelResidencyLock,
  type InferenceScopeRows,
  type ModelResidencyTarget,
} from './model-residency-store.js'

/**
 * Where a team's models run: one of three alternative places (Anywhere,
 * United States only, European Union only).
 *
 * The organisation's own place (`inference.residency`, organisation row;
 * Anywhere when it has chosen nothing) is the default. Its "Require these
 * settings for every team" switch — the `locked` flag on that row — decides
 * what the default means:
 *
 * - **off:** each team may choose any place for itself (the team row; none
 *   means it follows the organisation and moves with it);
 * - **on:** every team runs in the organisation's place. Team rows are kept
 *   and ignored at read time, so turning the switch off brings them back.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

export class ModelResidencyError extends Error {
  override readonly name = 'ModelResidencyError'

  constructor(readonly code: string, message: string) {
    super(message)
  }
}

export type EffectiveModelResidency = { residency: ModelResidency; source: ModelResidencySource }

/** The organisation's place: its own value, else Anywhere. */
export const organisationModelResidency = (rows: InferenceScopeRows): ModelResidency =>
  rows.organisation.residency ?? DEFAULT_MODEL_RESIDENCY

/** Where these rows say a team runs, and why. Pure. */
export const effectiveModelResidency = (rows: InferenceScopeRows): EffectiveModelResidency => {
  const organisation = organisationModelResidency(rows)
  if (rows.organisation.required) return { residency: organisation, source: 'organisation_required' }
  if (rows.team?.residency) return { residency: rows.team.residency, source: 'team' }
  return { residency: organisation, source: 'organisation_default' }
}

/** Where a team (or the organisation itself, with no team) runs, and why. */
export const resolveModelResidencyPlace = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  target: ModelResidencyTarget,
): Promise<EffectiveModelResidency> => effectiveModelResidency(await readInferenceScopeRows(prisma, target))

/** The place every run and picker of this team (or the organisation, with no team) answers to. */
export const resolveModelResidency = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  target: ModelResidencyTarget,
): Promise<ModelResidency> => (await resolveModelResidencyPlace(prisma, target)).residency

/** What each place would offer, from the plan in force and the live catalogue (names only). */
export const modelOffersByResidency = async (
  prisma: Pick<PrismaClient, 'installationSetting'>,
  sources: ModelTierPlanSources,
) => {
  const [plan, catalogue] = await Promise.all([
    readModelTierPlan(prisma),
    readModelTierChoices(() => readModelTierCatalogue(sources.catalogue)),
  ])
  return composeModelTierOffersByResidency({
    catalogue: catalogue.choices,
    deploymentDefault: deploymentDefaultModel(sources.config),
    plan: plan.value,
    prices: sources.prices,
  })
}

/** The refusal a team write gets while the organisation requires its own settings. */
export const requiredByOrganisationError = (): ScopedSettingError =>
  new ScopedSettingError(SCOPED_SETTING_ERROR_CODES.LOCKED_ABOVE, lockExplanation('organization'))

/**
 * Write the organisation's place, or a team's own place (`value: null`: the
 * team follows the organisation again; at the organisation it means Anywhere).
 * Authorization is the caller's.
 *
 * Refusals: a team write while the switch is on (`SETTING_LOCKED_ABOVE`,
 * clearing included); a place this installation offers no level for
 * (`MODEL_RESIDENCY_UNAVAILABLE`). A team may choose any place, wider than the
 * organisation's included. The organisation's write keeps its switch as it is.
 */
export const writeModelResidency = async (
  prisma: PrismaClient,
  input: ModelTierPlanSources & {
    organizationId: string
    scope: ModelResidencyScope
    /** The team being written; ignored at organisation scope. */
    teamId: string | null
    updatedByUserId: string
    value: ModelResidency | null
  },
): Promise<void> => {
  const teamId = input.scope === 'team' ? input.teamId : null
  if (input.scope === 'team' && !teamId) {
    throw new ModelResidencyError('VALIDATION_ERROR', 'A team setting needs a team.')
  }
  // The catalogue is read before the lock: it is a network call, and the
  // place's availability is the installation's, not this organisation's.
  const offers = input.value === null ? null : await modelOffersByResidency(prisma, input)
  if (input.value !== null && offers!.ladders[input.value].length === 0) {
    throw new ModelResidencyError(
      MODEL_RESIDENCY_ERROR_CODES.UNAVAILABLE,
      'No model is set up for that place on this installation.',
    )
  }
  await withModelResidencyLock(prisma, input.organizationId, async (tx) => {
    const rows = await readInferenceScopeRows(tx, { organizationId: input.organizationId, teamId })
    if (input.scope === 'team' && rows.organisation.required) throw requiredByOrganisationError()
    await upsertInferenceScopeRow(tx, {
      key: MODEL_RESIDENCY_SETTING_KEY,
      locked: input.scope === 'organization' ? rows.organisation.required : false,
      organizationId: input.organizationId,
      scope: input.scope,
      teamId,
      updatedByUserId: input.updatedByUserId,
      value: input.value,
    })
  })
}

/**
 * Turn the organisation's "Require these settings for every team" switch on
 * or off: the lock on its place row and on its level-access row, written in
 * one transaction. The values themselves are kept as they are, and so are
 * every team's own rows.
 */
export const writeModelResidencyRequired = async (
  prisma: PrismaClient,
  input: { organizationId: string; required: boolean; updatedByUserId: string },
): Promise<void> => withModelResidencyLock(prisma, input.organizationId, async (tx) => {
  const rows = await readInferenceScopeRows(tx, { organizationId: input.organizationId, teamId: null })
  const common = {
    locked: input.required,
    organizationId: input.organizationId,
    scope: 'organization' as const,
    teamId: null,
    updatedByUserId: input.updatedByUserId,
  }
  await upsertInferenceScopeRow(tx, { ...common, key: MODEL_RESIDENCY_SETTING_KEY, value: rows.organisation.residency })
  const access = rows.organisation.levelAccess
  await upsertInferenceScopeRow(tx, {
    ...common,
    key: MODEL_LEVEL_ACCESS_SETTING_KEY,
    value: Object.keys(access).length > 0 ? access : null,
  })
})
