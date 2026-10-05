import type { PrismaClient } from '@prisma/client'
import { resolveScopedSetting, type ResolvedSetting, type SettingScope } from '@nessie/runtime'
import {
  InstallationModelTiersValueSchema,
  MODEL_TIERS_SETTING_KEY,
  ModelTiersValueSchema,
  sortModelTiers,
  type InstallationModelTiersValue,
  type ModelTierScope,
  type ModelTiersSettings,
  type ModelTiersValue,
} from '@nessie/schemas'

/**
 * Which ladder of simple model choices is in force, and where it came from:
 * installation → organisation → team, most specific wins, and the walk stops
 * at the first level marked `locked`.
 *
 * The installation is the cascade's root but not a `ScopedSetting` level —
 * every `ScopedSetting` row carries an organisation, which the installation
 * has none of — so its row lives in `installation_settings` and is composed
 * here *in front of* the one settings cascade (`resolveScopedSetting`), never
 * beside it as a second ordering: an installation lock is the answer for
 * everybody; otherwise the organisation-and-team walk answers, and where it
 * sets no ladder, the installation's is the one in force.
 *
 * Plan: docs/plans/2026-10-05-agent-setup-modes.md → "Resolution".
 */

/** The installation's own row: its operator's setup and whether organisations may set their own levels. */
export type InstallationModelTiersRow = {
  locked: boolean
  value: InstallationModelTiersValue | null
}

export type ModelTierCascade = ModelTiersSettings['resolved']

export type ModelTierCascadeReader = Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>

/** The sentence beside a control the installation's operator has locked. */
export const INSTALLATION_LOCK_EXPLANATION =
  'This has been set for the whole installation and cannot be changed here.'

/**
 * An installation value as an organisation or team reads it: the levels and
 * the picker default, and nothing installation-only — the reference amount
 * and the credits-per-dollar conversion stay the operator's, and reach people
 * only as the estimates they produce.
 */
export const projectInstallationModelTiers = (value: InstallationModelTiersValue): ModelTiersValue => ({
  enabled: value.enabled,
  tiers: sortModelTiers(value.tiers.map(({ label, level, model, provider }) => ({ label, level, model, provider }))),
})

export const parseStoredModelTiers = (value: unknown): ModelTiersValue | null =>
  value === null || value === undefined ? null : ModelTiersValueSchema.parse(value)

/** The installation's row, or null when its operator has never saved one. */
export const readInstallationModelTiers = async (
  prisma: Pick<PrismaClient, 'installationSetting'>,
): Promise<InstallationModelTiersRow | null> => {
  const row = await prisma.installationSetting.findUnique({
    select: { locked: true, value: true },
    where: { key: MODEL_TIERS_SETTING_KEY },
  })
  if (!row) return null
  return {
    locked: row.locked,
    value: row.value === null ? null : InstallationModelTiersValueSchema.parse(row.value),
  }
}

/** No personal level is ever resolved here, so the settings cascade can only name these two. */
export const modelTierScopeOf = (scope: SettingScope | null): ModelTierScope | null => {
  if (scope === 'user') {
    throw new Error('Simple model choices have no personal level.')
  }
  return scope
}

/** Nothing set at the organisation or its team: what `above` composes from at an organisation. */
export const NO_SCOPED_MODEL_TIERS: ResolvedSetting = {
  key: MODEL_TIERS_SETTING_KEY,
  lockedAtScope: null,
  setAtScope: null,
  value: null,
}

/**
 * The installation step, then the organisation-and-team walk. Pure, so every
 * combination of rows and locks is directly testable.
 *
 * `scoped` is `resolveScopedSetting`'s answer for the same target, which has
 * already applied an organisation lock (a lock that carries no value pins
 * whatever resolved above it — here, the installation's ladder).
 *
 * An installation value with no levels is not a ladder: the walk goes on as
 * if it had none. Its two numbers still give estimates to whatever ladder is
 * in force (`model-tier-estimates.ts`).
 */
export const composeModelTierCascade = (
  installation: InstallationModelTiersRow | null,
  scoped: ResolvedSetting,
): ModelTierCascade => {
  const fromInstallation = installation?.value && installation.value.tiers.length > 0
    ? { setAtScope: 'installation' as const, value: projectInstallationModelTiers(installation.value) }
    : { setAtScope: null, value: null }
  if (installation?.locked) return { ...fromInstallation, lockedAtScope: 'installation' }

  const lockedAtScope = modelTierScopeOf(scoped.lockedAtScope)
  const own = parseStoredModelTiers(scoped.value)
  if (own) return { lockedAtScope, setAtScope: modelTierScopeOf(scoped.setAtScope), value: own }
  return { ...fromInstallation, lockedAtScope }
}

export type ModelTierCascadeRead = {
  installation: InstallationModelTiersRow | null
  resolved: ModelTierCascade
  /** The organisation-and-team walk alone, whose lock `writeScopedSetting` enforces. */
  scoped: ResolvedSetting
}

/** What is in force for one organisation, at one of its teams or at the organisation itself. */
export const resolveModelTierCascade = async (
  prisma: ModelTierCascadeReader,
  target: { organizationId: string; teamId: string | null },
): Promise<ModelTierCascadeRead> => {
  const [installation, scoped] = await Promise.all([
    readInstallationModelTiers(prisma),
    resolveScopedSetting(prisma, target, MODEL_TIERS_SETTING_KEY),
  ])
  return { installation, resolved: composeModelTierCascade(installation, scoped), scoped }
}
