import type { PrismaClient } from '@prisma/client'
import {
  lockExplanation,
  SCOPED_SETTING_ERROR_CODES,
  ScopedSettingError,
  writeScopedSetting,
} from '@nessie/runtime'
import {
  DEFAULT_MODEL_RESIDENCY,
  isModelResidencyWithin,
  MODEL_RESIDENCY_ERROR_CODES,
  MODEL_RESIDENCY_SETTING_KEY,
  ModelResidencySchema,
  narrowerModelResidency,
  type ModelResidency,
  type ModelResidencyScope,
  type ModelResidencySettings,
} from '@nessie/schemas'

import { composeModelTierOffersByResidency, deploymentDefaultModel } from './model-tier-offers.js'
import { readModelTierPlan, type ModelTierPlanSources } from './model-tier-plan.js'
import { readModelTierCatalogue, readModelTierChoices } from './model-tiers.js'

/**
 * Where an organisation's models may run: one residency per organisation
 * (`inference.residency`, a `ScopedSetting`), which a team may narrow and
 * never widen. There is no personal level.
 *
 * The effective residency is the organisation's own value (default Anywhere)
 * narrowed by the team's own value; under the organisation's lock the team's
 * row is ignored. Narrowing is applied at read time, so an organisation may
 * narrow below a team's stored value and the team simply follows.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

export class ModelResidencyError extends Error {
  override readonly name = 'ModelResidencyError'

  constructor(readonly code: string, message: string) {
    super(message)
  }
}

type ResidencyRow = { locked: boolean; value: ModelResidency | null }

export type ModelResidencyRows = {
  organisation: ResidencyRow
  /** Null when no team was asked about. */
  team: ResidencyRow | null
}

export type ModelResidencyTarget = { organizationId: string; teamId: string | null }

/** A stored value as a residency; anything else is "chosen nothing". */
export const parseStoredModelResidency = (value: unknown): ModelResidency | null => {
  const parsed = ModelResidencySchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const NO_ROW: ResidencyRow = { locked: false, value: null }

/** The organisation's own row and, when asked, the team's — newest first, as the settings resolver reads. */
export const readModelResidencyRows = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  target: ModelResidencyTarget,
): Promise<ModelResidencyRows> => {
  const rows = await prisma.scopedSetting.findMany({
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { locked: true, scope: true, teamId: true, value: true },
    where: {
      key: MODEL_RESIDENCY_SETTING_KEY,
      organizationId: target.organizationId,
      userId: null,
      OR: [
        { scope: 'organization', teamId: null },
        ...(target.teamId ? [{ scope: 'team' as const, teamId: target.teamId }] : []),
      ],
    },
  })
  const rowOf = (scope: 'organization' | 'team'): ResidencyRow => {
    const row = rows.find((candidate) => candidate.scope === scope)
    return row ? { locked: row.locked, value: parseStoredModelResidency(row.value) } : NO_ROW
  }
  return { organisation: rowOf('organization'), team: target.teamId ? rowOf('team') : null }
}

/** The organisation's residency: its own value, else Anywhere. */
export const organisationModelResidency = (rows: ModelResidencyRows): ModelResidency =>
  rows.organisation.value ?? DEFAULT_MODEL_RESIDENCY

/** The residency in force for these rows: the organisation's, narrowed by the team's unless locked. Pure. */
export const effectiveModelResidency = (rows: ModelResidencyRows): ModelResidency => {
  const organisation = organisationModelResidency(rows)
  if (rows.organisation.locked || !rows.team?.value) return organisation
  return narrowerModelResidency(organisation, rows.team.value)
}

/** The residency every run and picker of this team (or the organisation itself, with no team) answers to. */
export const resolveModelResidency = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  target: ModelResidencyTarget,
): Promise<ModelResidency> => effectiveModelResidency(await readModelResidencyRows(prisma, target))

export type ModelResidencyLevel = {
  organizationId: string
  scope: ModelResidencyScope
  /** The team being edited; required at team scope and ignored at organisation scope. */
  teamId: string | null
}

const levelTeamId = (level: ModelResidencyLevel): string | null => (level.scope === 'team' ? level.teamId : null)

/** What each residency would offer, from the plan in force and the live catalogue (names only). */
const offersByResidency = async (prisma: Pick<PrismaClient, 'installationSetting'>, sources: ModelTierPlanSources) => {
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

type ResidencyPrisma = Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>

const assembleSettings = (
  level: ModelResidencyLevel,
  rows: ModelResidencyRows,
  offers: Awaited<ReturnType<typeof offersByResidency>>,
): ModelResidencySettings => {
  const teamId = levelTeamId(level)
  const own = level.scope === 'team' ? rows.team ?? NO_ROW : rows.organisation
  return {
    effective: level.scope === 'team' ? effectiveModelResidency(rows) : organisationModelResidency(rows),
    ladders: offers.ladders,
    organisation: level.scope === 'team'
      ? { locked: rows.organisation.locked, value: organisationModelResidency(rows) }
      : null,
    own: { locked: own.locked, value: own.value },
    referenceCredits: offers.referenceCredits,
    scope: level.scope,
    teamId,
  }
}

/** One level's own choice, what applies there, the organisation's bound at a team, and each residency's tiers. */
export const readModelResidencySettings = async (
  prisma: ResidencyPrisma,
  input: ModelResidencyLevel & ModelTierPlanSources,
): Promise<ModelResidencySettings> => {
  const teamId = levelTeamId(input)
  const [rows, offers] = await Promise.all([
    readModelResidencyRows(prisma, { organizationId: input.organizationId, teamId }),
    offersByResidency(prisma, input),
  ])
  return assembleSettings(input, rows, offers)
}

/**
 * Write one level's residency, or clear it with `value: null` — a team then
 * follows its organisation, an organisation goes back to Anywhere.
 *
 * Refusals, in order: a team under its organisation's lock
 * (`SETTING_LOCKED_ABOVE`, clearing included, and `writeScopedSetting` refuses
 * it again under its advisory lock); a team value wider than its
 * organisation's (`MODEL_RESIDENCY_WIDER_THAN_ORGANISATION`); a residency this
 * installation offers no tier for (`MODEL_RESIDENCY_UNAVAILABLE`). An
 * organisation may narrow below a team's stored value: the team's effective
 * residency is narrowed at read time.
 *
 * `locked` is the organisation's alone and is written false at a team.
 */
export const writeModelResidency = async (
  prisma: PrismaClient,
  input: ModelResidencyLevel & ModelTierPlanSources & {
    locked: boolean
    updatedByUserId: string
    value: ModelResidency | null
  },
): Promise<ModelResidencySettings> => {
  const teamId = levelTeamId(input)
  const [rows, offers] = await Promise.all([
    readModelResidencyRows(prisma, { organizationId: input.organizationId, teamId }),
    offersByResidency(prisma, input),
  ])
  if (input.scope === 'team' && rows.organisation.locked) {
    throw new ScopedSettingError(SCOPED_SETTING_ERROR_CODES.LOCKED_ABOVE, lockExplanation('organization'))
  }
  if (input.value !== null) {
    if (input.scope === 'team' && !isModelResidencyWithin(input.value, organisationModelResidency(rows))) {
      throw new ModelResidencyError(
        MODEL_RESIDENCY_ERROR_CODES.WIDER_THAN_ORGANISATION,
        'A team may only narrow where its organisation allows models to run.',
      )
    }
    if (offers.ladders[input.value].length === 0) {
      throw new ModelResidencyError(
        MODEL_RESIDENCY_ERROR_CODES.UNAVAILABLE,
        'No model is set up for that residency on this installation.',
      )
    }
  }

  await writeScopedSetting(prisma, {
    key: MODEL_RESIDENCY_SETTING_KEY,
    locked: input.scope === 'organization' ? input.locked : false,
    organizationId: input.organizationId,
    scope: input.scope,
    teamId,
    updatedByUserId: input.updatedByUserId,
    value: input.value,
  })
  return assembleSettings(
    input,
    await readModelResidencyRows(prisma, { organizationId: input.organizationId, teamId }),
    offers,
  )
}
