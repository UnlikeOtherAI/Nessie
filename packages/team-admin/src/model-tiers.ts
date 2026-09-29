import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import {
  isLockedAbove,
  lockExplanation,
  resolveScopedSetting,
  SCOPED_SETTING_ERROR_CODES,
  ScopedSettingError,
  writeScopedSetting,
  type SettingScope,
} from '@nessie/runtime'
import {
  findModelTiersStructureProblem,
  MODEL_TIERS_ERROR_CODES,
  MODEL_TIERS_SETTING_KEY,
  ModelTierChoiceSchema,
  ModelTiersValueSchema,
  sortModelTiers,
  type AgentModelOption,
  type EffectiveModelTiers,
  type ModelTierChoice,
  type ModelTierScope,
  type ModelTiersProblem,
  type ModelTiersSettings,
  type ModelTiersValue,
} from '@nessie/schemas'

import {
  isModelPairSelectableAtScope,
  loadScopeDisabledModelPairs,
  modelPairKey,
} from './inference-model-availability.js'
import { recordServedRequestShape } from './deployment-model-rows.js'
import {
  LedgerAgentModelCatalogError,
  listLedgerAgentModels,
} from './ledger-agent-model-catalog.js'

/**
 * Simple model choices, read and written through the one settings cascade
 * (`inference.modelTiers`, organisation → team, no personal level).
 *
 * Presentation, not authorization: the levels decide what the agent model
 * picker offers and how a model is named. Availability on `/admin/models`
 * stays the only authorization, so the effective read is deliberately NOT
 * filtered by it — the picker intersects the levels with its own already
 * filtered options, and every other surface only needs the name.
 *
 * Plan: docs/plans/2026-09-28-simple-model-choices.md. Rule:
 * docs/standards/inference-model-availability.md → "Simple model choices".
 */

export class ModelTiersError extends Error {
  override readonly name = 'ModelTiersError'

  constructor(readonly code: string, message: string, readonly level?: number) {
    super(message)
  }
}

/** Where the live Ledger catalogue is read from, exactly as the catalogue routes read it. */
export type ModelTierCatalogueSource = {
  config: Pick<ModelConfig, 'apiKey' | 'baseUrl'>
  ledgerPublicUrl?: string
  /**
   * Lazy, so a signing refusal (`ledgerAgentModelCatalogRequestHeaders`) is
   * the same unreadable catalogue a Ledger outage is, not a failed request.
   */
  requestHeaders: () => Promise<Record<string, string>>
}

export type ModelTiersLevel = {
  organizationId: string
  scope: ModelTierScope
  /** The team being edited; required at team scope and ignored at organisation scope. */
  teamId: string | null
}

type ChoicesRead = Pick<ModelTiersSettings, 'catalogueError' | 'choices'>

const parseStoredModelTiers = (value: unknown): ModelTiersValue | null =>
  value === null || value === undefined ? null : ModelTiersValueSchema.parse(value)

/** No personal level is ever resolved here, so the cascade can only name these two. */
const tierScope = (scope: SettingScope | null): ModelTierScope | null => {
  if (scope === 'user') {
    throw new Error('Simple model choices have no personal level.')
  }
  return scope
}

const levelTeamId = (level: ModelTiersLevel): string | null =>
  level.scope === 'team' ? level.teamId : null

/**
 * The levels a person picking a model sees, for one team (or none). Switched
 * off, or never set, is `{ enabled: false, tiers: [] }`.
 */
export const resolveEffectiveModelTiers = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  target: { organizationId: string; teamId: string | null },
): Promise<EffectiveModelTiers> => {
  const resolved = await resolveScopedSetting(prisma, {
    organizationId: target.organizationId,
    teamId: target.teamId,
  }, MODEL_TIERS_SETTING_KEY)
  const value = parseStoredModelTiers(resolved.value)
  if (!value?.enabled) return { enabled: false, tiers: [] }
  return { enabled: true, tiers: sortModelTiers(value.tiers) }
}

/**
 * The live Ledger pairs a level may map to at this scope: the catalogue less
 * the organisation's switched-off pairs and, at a team, the team's own — the
 * filter the agent picker applies (`isModelPairSelectableAtScope`). Throws
 * `LedgerAgentModelCatalogError` when the catalogue cannot be read.
 */
const listSelectableCatalogue = async (
  prisma: PrismaClient,
  input: { catalogue: ModelTierCatalogueSource; organizationId: string; teamId: string | null },
): Promise<AgentModelOption[]> => {
  const readCatalogue = async () => listLedgerAgentModels({
    config: input.catalogue.config,
    ...(input.catalogue.ledgerPublicUrl
      ? { ledgerPublicUrl: input.catalogue.ledgerPublicUrl }
      : {}),
    requestHeaders: await input.catalogue.requestHeaders(),
  })
  const [catalogue, disabled] = await Promise.all([
    readCatalogue(),
    loadScopeDisabledModelPairs(prisma, input.organizationId, input.teamId),
  ])
  return catalogue
    .filter((option) => isModelPairSelectableAtScope(disabled, option.provider, option.model))
}

export const listModelTierChoices = async (
  prisma: PrismaClient,
  input: { catalogue: ModelTierCatalogueSource; organizationId: string; teamId: string | null },
): Promise<ModelTierChoice[]> =>
  (await listSelectableCatalogue(prisma, input)).map((option) => ModelTierChoiceSchema.parse(option))

/**
 * A level whose model may not be chosen here. An unchanged level — the same
 * level on the same pair as this scope's stored value — passes even when its
 * pair has since been switched off or withdrawn, as `previousSelection` does
 * for agents: otherwise turning one model off would block renaming every other
 * level. Such a level stays saved, is flagged on the admin page, and is not
 * offered in the picker.
 */
export const findUnavailableModelTier = (
  value: ModelTiersValue,
  input: {
    previous: ModelTiersValue | null
    selectable: ReadonlyArray<Pick<ModelTierChoice, 'model' | 'provider'>>
  },
): ModelTiersProblem | null => {
  const selectable = new Set(input.selectable.map((choice) => modelPairKey(choice.provider, choice.model)))
  const unchanged = new Set((input.previous?.tiers ?? []).map((tier) =>
    `${tier.level}:${modelPairKey(tier.provider, tier.model)}`))
  for (const tier of sortModelTiers(value.tiers)) {
    const pair = modelPairKey(tier.provider, tier.model)
    if (selectable.has(pair) || unchanged.has(`${tier.level}:${pair}`)) continue
    return {
      code: MODEL_TIERS_ERROR_CODES.MODEL_UNAVAILABLE,
      level: tier.level,
      message: `Level ${tier.level} uses a model that is not available here. `
        + 'Choose one of the models this scope may use under Admin › AI models.',
    }
  }
  return null
}

const readOwnLevel = async (
  prisma: PrismaClient,
  level: ModelTiersLevel,
): Promise<ModelTiersSettings['own']> => {
  const row = await prisma.scopedSetting.findFirst({
    // Newest first, as the resolver reads: the partial unique indexes allow
    // one row per level, and this never depends on that holding.
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { locked: true, value: true },
    where: {
      key: MODEL_TIERS_SETTING_KEY,
      organizationId: level.organizationId,
      scope: level.scope,
      teamId: levelTeamId(level),
      userId: null,
    },
  })
  return { locked: row?.locked ?? false, value: parseStoredModelTiers(row?.value) }
}

const readResolvedLevel = async (
  prisma: PrismaClient,
  level: ModelTiersLevel,
): Promise<ModelTiersSettings['resolved']> => {
  const resolved = await resolveScopedSetting(prisma, {
    organizationId: level.organizationId,
    teamId: levelTeamId(level),
  }, MODEL_TIERS_SETTING_KEY)
  return {
    lockedAtScope: tierScope(resolved.lockedAtScope),
    setAtScope: tierScope(resolved.setAtScope),
    value: parseStoredModelTiers(resolved.value),
  }
}

/** A catalogue that cannot be read is said, never guessed: the page shows why instead of a list. */
const readChoices = async (
  prisma: PrismaClient,
  level: ModelTiersLevel,
  catalogue: ModelTierCatalogueSource,
): Promise<ChoicesRead> => {
  try {
    const choices = await listModelTierChoices(prisma, {
      catalogue,
      organizationId: level.organizationId,
      teamId: levelTeamId(level),
    })
    return { catalogueError: null, choices }
  } catch (error) {
    if (error instanceof LedgerAgentModelCatalogError) {
      return { catalogueError: { code: error.code, message: error.message }, choices: null }
    }
    throw error
  }
}

const assembleSettings = async (
  prisma: PrismaClient,
  level: ModelTiersLevel,
  choices: ChoicesRead,
): Promise<ModelTiersSettings> => {
  const [own, resolved] = await Promise.all([
    readOwnLevel(prisma, level),
    readResolvedLevel(prisma, level),
  ])
  return { ...choices, own, resolved, scope: level.scope, teamId: levelTeamId(level) }
}

/** One level's own row, what is in force there and where from, and the models it may map. */
export const readModelTierSettings = async (
  prisma: PrismaClient,
  input: ModelTiersLevel & { catalogue: ModelTierCatalogueSource },
): Promise<ModelTiersSettings> =>
  assembleSettings(prisma, input, await readChoices(prisma, input, input.catalogue))

/**
 * Write one level's ladder, or clear it with `value: null` (a team then uses
 * the organisation's). Refusals carry `MODEL_TIERS_*` codes; a level under an
 * organisation lock is refused with `SETTING_LOCKED_ABOVE` before anything is
 * validated, and `writeScopedSetting` refuses it again under its own lock.
 * Validating a ladder needs the live catalogue, so a Ledger that cannot be
 * read throws `LedgerAgentModelCatalogError` and nothing is written.
 *
 * `locked` is the organisation's alone: there is no personal level for a team
 * to lock against, so it is written false at a team.
 */
export const writeModelTierSettings = async (
  prisma: PrismaClient,
  input: ModelTiersLevel & {
    catalogue: ModelTierCatalogueSource
    locked: boolean
    updatedByUserId: string
    value: ModelTiersValue | null
  },
): Promise<ModelTiersSettings> => {
  const [own, resolved] = await Promise.all([
    readOwnLevel(prisma, input),
    readResolvedLevel(prisma, input),
  ])
  if (isLockedAbove(resolved, input.scope)) {
    throw new ScopedSettingError(
      SCOPED_SETTING_ERROR_CODES.LOCKED_ABOVE,
      lockExplanation(resolved.lockedAtScope as SettingScope),
    )
  }

  let choices: ChoicesRead | null = null
  let stored: ModelTiersValue | null = null
  if (input.value !== null) {
    const structure = findModelTiersStructureProblem(input.value)
    if (structure) throw new ModelTiersError(structure.code, structure.message, structure.level)
    const catalogue = await listSelectableCatalogue(prisma, {
      catalogue: input.catalogue,
      organizationId: input.organizationId,
      teamId: levelTeamId(input),
    })
    const selectable = catalogue.map((option) => ModelTierChoiceSchema.parse(option))
    const unavailable = findUnavailableModelTier(input.value, { previous: own.value, selectable })
    if (unavailable) throw new ModelTiersError(unavailable.code, unavailable.message, unavailable.level)
    // The catalogue was read for this save: each level's pair has the one
    // wire Ledger serves it on recorded, where the worker reads it from.
    for (const tier of input.value.tiers) {
      const option = catalogue.find((entry) => entry.provider === tier.provider && entry.model === tier.model)
      if (option) {
        await recordServedRequestShape(prisma, {
          actorId: input.updatedByUserId, option, organizationId: input.organizationId,
        })
      }
    }
    choices = { catalogueError: null, choices: selectable }
    stored = { enabled: input.value.enabled, tiers: sortModelTiers(input.value.tiers) }
  }

  await writeScopedSetting(prisma, {
    key: MODEL_TIERS_SETTING_KEY,
    locked: input.scope === 'organization' ? input.locked : false,
    organizationId: input.organizationId,
    scope: input.scope,
    teamId: levelTeamId(input),
    updatedByUserId: input.updatedByUserId,
    value: stored,
  })
  return assembleSettings(prisma, input, choices ?? await readChoices(prisma, input, input.catalogue))
}
