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
  sortModelTiers,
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
import {
  LedgerAgentModelCatalogError,
  listLedgerAgentModels,
} from './ledger-agent-model-catalog.js'
import { effectiveModelTiersFrom, type ModelTierPriceSource } from './model-tier-estimates.js'
import {
  composeModelTierCascade,
  INSTALLATION_LOCK_EXPLANATION,
  NO_SCOPED_MODEL_TIERS,
  parseStoredModelTiers,
  resolveModelTierCascade,
  type ModelTierCascadeReader,
} from './model-tiers-cascade.js'

/**
 * Simple model choices, read and written through the one settings cascade
 * (`inference.modelTiers`, organisation → team, no personal level), with the
 * installation's defaults as its root (`model-tiers-cascade.ts`).
 *
 * Presentation, not authorization: the levels decide what the agent model
 * picker offers and how a model is named. Availability on `/admin/models`
 * stays the only authorization, so the effective read is deliberately NOT
 * filtered by it — the picker intersects the levels with its own already
 * filtered options, and every other surface only needs the name.
 *
 * Plans: docs/plans/2026-09-28-simple-model-choices.md,
 * docs/plans/2026-10-05-agent-setup-modes.md. Rule:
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

/** The live models a level may map to, or why they could not be read. */
export type ModelTierChoicesRead = Pick<ModelTiersSettings, 'catalogueError' | 'choices'>

const levelTeamId = (level: ModelTiersLevel): string | null =>
  level.scope === 'team' ? level.teamId : null

/**
 * The levels a person picking a model sees, for one team (or none): the
 * picker's `enabled` / `tiers`, and the `ladder` Simple agent setup offers,
 * each with what credits buy on it at today's prices. Nothing set anywhere is
 * `{ enabled: false, tiers: [], ladder: [], referenceCredits: null }`.
 */
export const resolveEffectiveModelTiers = async (
  prisma: ModelTierCascadeReader,
  target: { organizationId: string; teamId: string | null },
  prices: ModelTierPriceSource,
): Promise<EffectiveModelTiers> => {
  const { installation, resolved } = await resolveModelTierCascade(prisma, target)
  return effectiveModelTiersFrom(resolved.value, installation?.value ?? null, prices)
}

/**
 * Every live Ledger pair, unfiltered. Throws `LedgerAgentModelCatalogError`
 * when the catalogue cannot be read.
 */
export const readModelTierCatalogue = async (
  catalogue: ModelTierCatalogueSource,
): Promise<ModelTierChoice[]> => {
  const options = await listLedgerAgentModels({
    config: catalogue.config,
    ...(catalogue.ledgerPublicUrl ? { ledgerPublicUrl: catalogue.ledgerPublicUrl } : {}),
    requestHeaders: await catalogue.requestHeaders(),
  })
  return options.map((option) => ModelTierChoiceSchema.parse(option))
}

/**
 * The live Ledger pairs a level may map to at this scope: the catalogue less
 * the organisation's switched-off pairs and, at a team, the team's own — the
 * filter the agent picker applies (`isModelPairSelectableAtScope`). Throws
 * `LedgerAgentModelCatalogError` when the catalogue cannot be read.
 */
export const listModelTierChoices = async (
  prisma: PrismaClient,
  input: { catalogue: ModelTierCatalogueSource; organizationId: string; teamId: string | null },
): Promise<ModelTierChoice[]> => {
  const [catalogue, disabled] = await Promise.all([
    readModelTierCatalogue(input.catalogue),
    loadScopeDisabledModelPairs(prisma, input.organizationId, input.teamId),
  ])
  return catalogue.filter((option) => isModelPairSelectableAtScope(disabled, option.provider, option.model))
}

/** A catalogue that cannot be read is said, never guessed: the page shows why instead of a list. */
export const readModelTierChoices = async (
  read: () => Promise<ModelTierChoice[]>,
): Promise<ModelTierChoicesRead> => {
  try {
    return { catalogueError: null, choices: await read() }
  } catch (error) {
    if (error instanceof LedgerAgentModelCatalogError) {
      return { catalogueError: { code: error.code, message: error.message }, choices: null }
    }
    throw error
  }
}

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

/**
 * What is in force at this level, and what would be with no row of its own:
 * at a team, its organisation's answer; at an organisation, the
 * installation's defaults.
 */
const readCascadeLevel = async (prisma: PrismaClient, level: ModelTiersLevel) => {
  const [cascade, scopedAbove] = await Promise.all([
    resolveModelTierCascade(prisma, { organizationId: level.organizationId, teamId: levelTeamId(level) }),
    level.scope === 'team'
      ? resolveScopedSetting(prisma, { organizationId: level.organizationId, teamId: null }, MODEL_TIERS_SETTING_KEY)
      : NO_SCOPED_MODEL_TIERS,
  ])
  const above = composeModelTierCascade(cascade.installation, scopedAbove)
  return { ...cascade, above: { setAtScope: above.setAtScope, value: above.value } }
}

const assembleSettings = async (
  prisma: PrismaClient,
  level: ModelTiersLevel,
  choices: ModelTierChoicesRead,
): Promise<ModelTiersSettings> => {
  const [own, cascade] = await Promise.all([
    readOwnLevel(prisma, level),
    readCascadeLevel(prisma, level),
  ])
  return {
    ...choices,
    above: cascade.above,
    own,
    resolved: cascade.resolved,
    scope: level.scope,
    teamId: levelTeamId(level),
  }
}

const readLevelChoices = (
  prisma: PrismaClient,
  level: ModelTiersLevel,
  catalogue: ModelTierCatalogueSource,
): Promise<ModelTierChoicesRead> => readModelTierChoices(() => listModelTierChoices(prisma, {
  catalogue,
  organizationId: level.organizationId,
  teamId: levelTeamId(level),
}))

/** One level's own row, what is in force there and where from, and the models it may map. */
export const readModelTierSettings = async (
  prisma: PrismaClient,
  input: ModelTiersLevel & { catalogue: ModelTierCatalogueSource },
): Promise<ModelTiersSettings> =>
  assembleSettings(prisma, input, await readLevelChoices(prisma, input, input.catalogue))

/**
 * Write one level's ladder, or clear it with `value: null` — a team then uses
 * the organisation's, an organisation the installation's. Refusals carry
 * `MODEL_TIERS_*` codes. Locks are judged before anything is validated:
 *
 * - under an installation lock a ladder is refused with `SETTING_LOCKED_ABOVE`
 *   at either level, and clearing passes — the row it clears is ignored under
 *   the lock anyway;
 * - under an organisation lock a team's write is refused, clearing included,
 *   and `writeScopedSetting` refuses it again under its own lock.
 *
 * An installation lock set between this check and the write is harmless: a
 * row below an installation lock is ignored at read, not trusted.
 *
 * Validating a ladder needs the live catalogue, so a Ledger that cannot be
 * read throws `LedgerAgentModelCatalogError` and nothing is written.
 *
 * `locked` is the organisation's alone — a lock may carry no value, pinning
 * the installation's defaults for every team — and is written false at a
 * team, which has no personal level below it to lock.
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
  const [own, cascade] = await Promise.all([
    readOwnLevel(prisma, input),
    resolveModelTierCascade(prisma, { organizationId: input.organizationId, teamId: levelTeamId(input) }),
  ])
  if (cascade.installation?.locked && input.value !== null) {
    throw new ScopedSettingError(SCOPED_SETTING_ERROR_CODES.LOCKED_ABOVE, INSTALLATION_LOCK_EXPLANATION)
  }
  if (isLockedAbove(cascade.scoped, input.scope)) {
    throw new ScopedSettingError(
      SCOPED_SETTING_ERROR_CODES.LOCKED_ABOVE,
      lockExplanation(cascade.scoped.lockedAtScope as SettingScope),
    )
  }

  let choices: ModelTierChoicesRead | null = null
  let stored: ModelTiersValue | null = null
  if (input.value !== null) {
    const structure = findModelTiersStructureProblem(input.value)
    if (structure) throw new ModelTiersError(structure.code, structure.message, structure.level)
    const selectable = await listModelTierChoices(prisma, {
      catalogue: input.catalogue,
      organizationId: input.organizationId,
      teamId: levelTeamId(input),
    })
    const unavailable = findUnavailableModelTier(input.value, { previous: own.value, selectable })
    if (unavailable) throw new ModelTiersError(unavailable.code, unavailable.message, unavailable.level)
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
  return assembleSettings(prisma, input, choices ?? await readLevelChoices(prisma, input, input.catalogue))
}
