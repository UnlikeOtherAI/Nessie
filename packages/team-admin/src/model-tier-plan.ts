import { Prisma, type PrismaClient } from '@prisma/client'
import {
  BUILT_IN_MODEL_TIER_PLAN,
  findModelTierPlanProblem,
  hostingRegionOf,
  MODEL_RESIDENCIES,
  MODEL_TIER_PLAN_ERROR_CODES,
  MODEL_TIER_PLAN_SETTING_KEY,
  ModelTierLadderSchema,
  ModelTierPlanSchema,
  sortModelTierLadder,
  type AgentModelTier,
  type ModelResidency,
  type ModelTierChoice,
  type ModelTierPlan,
  type ModelTierPlanChoice,
  type ModelTierPlanSettings,
} from '@nessie/schemas'
import { z } from 'zod'

import { modelPairKey } from './inference-model-availability.js'
import type { ModelTierPriceSource } from './model-tier-estimates.js'
import {
  composeModelTierOffersByResidency,
  deploymentDefaultModel,
  type DeploymentModelConfig,
} from './model-tier-offers.js'
import {
  readModelTierCatalogue,
  readModelTierChoices,
  type ModelTierCatalogueSource,
} from './model-tiers.js'

/**
 * The installation's model tier plan: which model, at which effort, answers
 * each tier under each residency. The instance operator's alone, stored in
 * `installation_settings` under `inference.modelTierPlan` and edited through
 * `GET` / `PUT /api/v1/inference/tier-plan`.
 *
 * The stored value may leave a place's ladder out, which means "the built-in
 * ladder for that place" (`BUILT_IN_MODEL_TIER_PLAN`, empty everywhere) —
 * the migration from the level-based defaults saves only Anywhere's — while
 * an explicit `[]` means no ladder too. Readers always get the composed full
 * plan.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

/**
 * The stored shape: every place's ladder optional. A ladder under a key that
 * is no place any more (the removed `eu_us`) is dropped on read.
 */
export const StoredModelTierPlanSchema = ModelTierPlanSchema.extend({
  ladders: z.object({
    eu: ModelTierLadderSchema.optional(),
    global: ModelTierLadderSchema.optional(),
    us: ModelTierLadderSchema.optional(),
  }),
})
export type StoredModelTierPlan = z.infer<typeof StoredModelTierPlanSchema>

export class ModelTierPlanError extends Error {
  override readonly name = 'ModelTierPlanError'

  constructor(
    readonly code: string,
    message: string,
    readonly residency: ModelResidency,
    readonly tier: AgentModelTier,
  ) {
    super(message)
  }
}

type InstallationSettingStore = Pick<PrismaClient, 'installationSetting'>

/** The full plan from a stored value (or none): an absent ladder is the built-in one. */
export const composeModelTierPlan = (stored: StoredModelTierPlan | null): ModelTierPlan => {
  if (!stored) return BUILT_IN_MODEL_TIER_PLAN
  const ladders = Object.fromEntries(MODEL_RESIDENCIES.map((residency) => [
    residency,
    sortModelTierLadder(stored.ladders[residency] ?? BUILT_IN_MODEL_TIER_PLAN.ladders[residency]),
  ])) as ModelTierPlan['ladders']
  return { creditsPerUsd: stored.creditsPerUsd, ladders, referenceCredits: stored.referenceCredits }
}

/**
 * The saved value, or null. A stored value that no longer parses is treated
 * as never saved, so the built-in plan answers rather than every run failing;
 * the operator's next save replaces it.
 */
export const readStoredModelTierPlan = async (
  prisma: InstallationSettingStore,
): Promise<StoredModelTierPlan | null> => {
  const row = await prisma.installationSetting.findUnique({
    select: { value: true },
    where: { key: MODEL_TIER_PLAN_SETTING_KEY },
  })
  if (!row || row.value === null) return null
  const parsed = StoredModelTierPlanSchema.safeParse(row.value)
  return parsed.success ? parsed.data : null
}

/** The plan in force and whether the operator saved it (false while the built-in plan answers). */
export const readModelTierPlan = async (
  prisma: InstallationSettingStore,
): Promise<{ saved: boolean; value: ModelTierPlan }> => {
  const stored = await readStoredModelTierPlan(prisma)
  return { saved: stored !== null, value: composeModelTierPlan(stored) }
}

export type ModelTierPlanSources = {
  catalogue: ModelTierCatalogueSource
  /** The deployment's configured model, which a residency with no ladder runs on. */
  config: DeploymentModelConfig
  prices: ModelTierPriceSource
}

const planChoicesOf = (choices: ModelTierChoice[] | null): ModelTierPlanChoice[] | null =>
  choices?.map((choice) => ({ ...choice, hostingRegion: hostingRegionOf(choice.provider) })) ?? null

const assembleSettings = async (
  plan: { saved: boolean; value: ModelTierPlan },
  catalogue: { catalogueError: ModelTierPlanSettings['catalogueError']; choices: ModelTierChoice[] | null },
  sources: ModelTierPlanSources,
): Promise<ModelTierPlanSettings> => {
  const deploymentDefault = deploymentDefaultModel(sources.config)
  const preview = await composeModelTierOffersByResidency({
    catalogue: catalogue.choices,
    deploymentDefault,
    plan: plan.value,
    prices: sources.prices,
  })
  return {
    catalogueError: catalogue.catalogueError,
    choices: planChoicesOf(catalogue.choices),
    deploymentDefault: deploymentDefault
      ? { ...deploymentDefault, hostingRegion: hostingRegionOf(deploymentDefault.provider) }
      : null,
    preview: preview.ladders,
    saved: plan.saved,
    value: plan.value,
  }
}

/** The plan in force, its preview at today's prices, the deployment default and every live model. */
export const readModelTierPlanSettings = async (
  prisma: InstallationSettingStore,
  sources: ModelTierPlanSources,
): Promise<ModelTierPlanSettings> => {
  const [plan, catalogue] = await Promise.all([
    readModelTierPlan(prisma),
    readModelTierChoices(() => readModelTierCatalogue(sources.catalogue)),
  ])
  return assembleSettings(plan, catalogue, sources)
}

const assignmentKey = (residency: ModelResidency, assignment: { model: string; provider: string; tier: string }) =>
  `${residency}\u0000${assignment.tier}\u0000${modelPairKey(assignment.provider, assignment.model)}`

/**
 * The assignments a write changes: a tier of a residency whose pair differs
 * from the plan in force. Effort alone is not a change of model.
 */
export const changedModelTierAssignments = (next: ModelTierPlan, current: ModelTierPlan) => {
  const unchanged = new Set(MODEL_RESIDENCIES.flatMap((residency) =>
    current.ladders[residency].map((assignment) => assignmentKey(residency, assignment))))
  return MODEL_RESIDENCIES.flatMap((residency) => sortModelTierLadder(next.ladders[residency])
    .filter((assignment) => !unchanged.has(assignmentKey(residency, assignment)))
    .map((assignment) => ({ assignment, residency })))
}

/**
 * Save the plan, or remove it with `value: null`, which puts the built-in plan
 * back in force.
 *
 * Refusals: the plan's own rules first (`findModelTierPlanProblem` — one
 * assignment per tier, Deep thinking above Standard, and in a region only a
 * service locked to that region), then every changed
 * assignment must name a model the live catalogue lists
 * (`MODEL_TIER_PLAN_MODEL_UNAVAILABLE`). An assignment unchanged from the plan
 * in force passes after its model was withdrawn, so one withdrawal never blocks
 * every other edit. A write that changes something needs the catalogue, so an
 * unreadable one throws `LedgerAgentModelCatalogError` and nothing is written.
 * One model may serve several tiers at different efforts.
 */
export const writeModelTierPlan = async (
  prisma: InstallationSettingStore,
  input: ModelTierPlanSources & { updatedByUserId: string; value: ModelTierPlan | null },
): Promise<ModelTierPlanSettings> => {
  let catalogue: ModelTierChoice[] | null = null
  let stored: ModelTierPlan | null = null
  if (input.value !== null) {
    const problem = findModelTierPlanProblem(input.value)
    if (problem) throw new ModelTierPlanError(problem.code, problem.message, problem.residency, problem.tier)
    const current = await readModelTierPlan(prisma)
    const changed = changedModelTierAssignments(input.value, current.value)
    if (changed.length > 0) {
      catalogue = await readModelTierCatalogue(input.catalogue)
      const listed = new Set(catalogue.map((choice) => modelPairKey(choice.provider, choice.model)))
      const unavailable = changed.find(({ assignment }) =>
        !listed.has(modelPairKey(assignment.provider, assignment.model)))
      if (unavailable) {
        throw new ModelTierPlanError(
          MODEL_TIER_PLAN_ERROR_CODES.MODEL_UNAVAILABLE,
          `The ${unavailable.assignment.tier} tier names a model Ledger does not offer. `
            + 'Choose one of the models it lists.',
          unavailable.residency,
          unavailable.assignment.tier,
        )
      }
    }
    stored = {
      creditsPerUsd: input.value.creditsPerUsd,
      ladders: {
        eu: sortModelTierLadder(input.value.ladders.eu),
        global: sortModelTierLadder(input.value.ladders.global),
        us: sortModelTierLadder(input.value.ladders.us),
      },
      referenceCredits: input.value.referenceCredits,
    }
  }

  if (stored === null) {
    await prisma.installationSetting.deleteMany({ where: { key: MODEL_TIER_PLAN_SETTING_KEY } })
  } else {
    const data = { locked: false, updatedByUserId: input.updatedByUserId, value: stored as Prisma.InputJsonObject }
    // One row per key, so a native upsert is the whole race: two operators
    // saving at once both land, the later one winning.
    await prisma.installationSetting.upsert({
      create: { ...data, key: MODEL_TIER_PLAN_SETTING_KEY },
      update: data,
      where: { key: MODEL_TIER_PLAN_SETTING_KEY },
    })
  }

  const answeredCatalogue = catalogue
    ? { catalogueError: null, choices: catalogue }
    : await readModelTierChoices(() => readModelTierCatalogue(input.catalogue))
  return assembleSettings(
    { saved: stored !== null, value: composeModelTierPlan(stored) },
    answeredCatalogue,
    input,
  )
}
