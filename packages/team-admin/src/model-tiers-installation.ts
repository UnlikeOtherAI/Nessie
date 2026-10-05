import { Prisma, type PrismaClient } from '@prisma/client'
import {
  findModelTiersStructureProblem,
  MODEL_TIERS_SETTING_KEY,
  sortModelTiers,
  type EffectiveModelTier,
  type InstallationModelTiersSettings,
  type InstallationModelTiersValue,
} from '@nessie/schemas'

import { estimateModelTiers, type ModelTierPriceSource } from './model-tier-estimates.js'
import {
  findUnavailableModelTier,
  ModelTiersError,
  readModelTierCatalogue,
  readModelTierChoices,
  type ModelTierCatalogueSource,
  type ModelTierChoicesRead,
} from './model-tiers.js'
import { readInstallationModelTiers } from './model-tiers-cascade.js'

/**
 * The installation's setup: the default model levels every organisation
 * starts from, and the two numbers every estimate needs — set by the instance
 * operator on Advanced › Default model levels and read through `GET` /
 * `PUT /api/inference/model-tiers/installation`.
 *
 * A level is validated against the live Ledger catalogue with no organisation
 * filter — an organisation that switched a pair off is simply not offered that
 * level, because the picker intersects the ladder with its own filtered
 * options. No price and no estimate is stored: `preview` is the saved levels
 * estimated at today's prices, as people are shown them.
 *
 * Plan: docs/plans/2026-10-05-agent-setup-modes.md.
 */

type InstallationSettingWriter = Pick<PrismaClient, 'installationSetting'>

type InstallationSources = {
  catalogue: ModelTierCatalogueSource
  prices: ModelTierPriceSource
}

/** The saved levels as people are shown them now; empty with nothing saved. */
const previewOf = (
  value: InstallationModelTiersValue | null,
  prices: ModelTierPriceSource,
): Promise<EffectiveModelTier[]> =>
  value ? estimateModelTiers(value.tiers, value, prices) : Promise.resolve([])

/**
 * The installation's row, its preview, and every live Ledger pair a level may
 * map to (`choices: null` when unreadable).
 */
export const readInstallationModelTierSettings = async (
  prisma: InstallationSettingWriter,
  input: InstallationSources,
): Promise<InstallationModelTiersSettings> => {
  const [row, choices] = await Promise.all([
    readInstallationModelTiers(prisma),
    readModelTierChoices(() => readModelTierCatalogue(input.catalogue)),
  ])
  const value = row?.value ?? null
  return { ...choices, locked: row?.locked ?? false, preview: await previewOf(value, input.prices), value }
}

/**
 * Write the installation's setup, or remove it with `value: null`.
 *
 * Refusals are the scopes' own codes; a level must be a live Ledger pair, and
 * an unchanged level — the same level on the same pair as the stored value —
 * passes after Ledger withdrew its pair, so one withdrawal never blocks
 * renaming the rest. Validating levels needs the catalogue, so a Ledger that
 * cannot be read throws `LedgerAgentModelCatalogError` and nothing is written;
 * a value with no levels checks nothing against it, and lands.
 *
 * `locked` ends every organisation's walk here: organisations, and so their
 * teams, may not set their own levels while it holds. A lock may carry no
 * value. Left out, the stored lock stands: a write that only changes the
 * levels must never unlock every organisation as a side effect.
 */
export const writeInstallationModelTierSettings = async (
  prisma: InstallationSettingWriter,
  input: InstallationSources & {
    locked?: boolean | undefined
    updatedByUserId: string
    value: InstallationModelTiersValue | null
  },
): Promise<InstallationModelTiersSettings> => {
  let stored: InstallationModelTiersValue | null = null
  let choices: ModelTierChoicesRead | null = null
  const previous = await readInstallationModelTiers(prisma)
  const locked = input.locked ?? previous?.locked ?? false
  if (input.value !== null) {
    const structure = findModelTiersStructureProblem(input.value)
    if (structure) throw new ModelTiersError(structure.code, structure.message, structure.level)
    if (input.value.tiers.length > 0) {
      const selectable = await readModelTierCatalogue(input.catalogue)
      const unavailable = findUnavailableModelTier(input.value, { previous: previous?.value ?? null, selectable })
      if (unavailable) {
        throw new ModelTiersError(
          unavailable.code,
          `Level ${unavailable.level} uses a model Ledger does not offer. Choose one of the models it lists.`,
          unavailable.level,
        )
      }
      choices = { catalogueError: null, choices: selectable }
    }
    stored = {
      creditsPerUsd: input.value.creditsPerUsd,
      enabled: input.value.enabled,
      referenceCredits: input.value.referenceCredits,
      tiers: sortModelTiers(input.value.tiers),
    }
  }

  const data = {
    locked,
    updatedByUserId: input.updatedByUserId,
    value: stored === null ? Prisma.DbNull : stored,
  }
  // One row per key, so a native upsert is the whole race: two operators
  // saving at once both land, the later one winning.
  await prisma.installationSetting.upsert({
    create: { ...data, key: MODEL_TIERS_SETTING_KEY },
    update: data,
    where: { key: MODEL_TIERS_SETTING_KEY },
  })
  const [answeredChoices, preview] = await Promise.all([
    choices ?? readModelTierChoices(() => readModelTierCatalogue(input.catalogue)),
    previewOf(stored, input.prices),
  ])
  return { ...answeredChoices, locked, preview, value: stored }
}
