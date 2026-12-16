import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput, UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  aggregateCatalogModels,
  applyDevModelDefaultsUpgrade,
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  createDefaultStoredDevModelPreferences,
  deriveDeletedPresetKeys,
  DEV_MODEL_CATALOG_SETTING_KEY,
  DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
  DEV_MODEL_PREFERENCES_MAX_ROWS,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
  DEV_MODEL_PRESET_DEFAULTS,
  DevModelPreferencesResponseSchema,
  matchesDevModelPreset,
  StoredDevModelCatalogSchema,
  StoredDevModelPreferencesSchema,
  type DevModelDiscoverySource,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
  type DevModelPreferencesUpdateBody,
  type StoredDevModelCatalog,
  type StoredDevModelPreferences,
} from '@nessie/schemas/dev-model-preferences'
import { resolveSelectedTeamManagement, SelectedTeamManagementError } from '@nessie/team-admin'

import { emitAuditEvent } from './audit.js'
import {
  discoverTeamDevModels,
  type DiscoverySnapshot,
} from './dev-model-discovery.js'

export { discoverTeamDevModels, type DiscoverySnapshot }

export type DevModelPreferencesDeps = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  uoaAssuranceResolver: UoaAssuranceResolver
}

export class DevModelPreferencesError extends Error {
  constructor(
    readonly code: 'FORBIDDEN' | 'CONFLICT' | 'TEAM_REQUIRED' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'STORAGE_CORRUPT',
    readonly status: number,
    message: string,
    readonly current?: DevModelPreferencesResponse,
  ) {
    super(message)
  }
}

const advisoryLockKey = (namespace: 'prefs' | 'catalog', organizationId: string, teamId: string): bigint => {
  const hash = createHash('sha256')
    .update(`dev.modelPreferences:${namespace}:${organizationId}:${teamId}`)
    .digest()
  return hash.readBigInt64BE(0)
}

const parseStoredPreferences = (raw: unknown): StoredDevModelPreferences => {
  if (raw === undefined || raw === null) return createDefaultStoredDevModelPreferences()
  const parsed = StoredDevModelPreferencesSchema.safeParse(raw)
  if (!parsed.success) {
    throw new DevModelPreferencesError(
      'STORAGE_CORRUPT',
      500,
      'Stored Dev model preferences failed schema validation and were not overwritten.',
    )
  }
  return parsed.data
}

const parseStoredCatalog = (raw: unknown): StoredDevModelCatalog => {
  if (raw === undefined || raw === null) return { version: 1, sources: {} }
  const parsed = StoredDevModelCatalogSchema.safeParse(raw)
  return parsed.success ? parsed.data : { version: 1, sources: {} }
}

const mergeCatalogSources = (
  existing: StoredDevModelCatalog,
  discovery: DiscoverySnapshot,
): { next: StoredDevModelCatalog; changed: boolean } => {
  const nextSources: Record<string, DevModelDiscoverySource> = {}
  for (const [sourceId, source] of Object.entries(discovery.observedSources)) {
    nextSources[sourceId] = source
  }
  for (const [sourceId, prev] of Object.entries(existing.sources)) {
    if (nextSources[sourceId]) continue
    // Preserve last-known evidence when a source was unreachable or discovery was partial;
    // drop a source only when it is confirmed removed/revoked from the team.
    if (
      discovery.incomplete
      || discovery.unreachableSourceIds.has(sourceId)
      || discovery.activeSourceIds.has(sourceId)
    ) {
      nextSources[sourceId] = prev
    }
  }
  const validated = StoredDevModelCatalogSchema.parse({ version: 1, sources: nextSources })
  const changed = JSON.stringify(validated.sources) !== JSON.stringify(existing.sources)
  return { next: validated, changed }
}

/**
 * Merges fresh discovery evidence into the separate `dev.modelPreferences.catalog`
 * setting under its own advisory lock. Never reads or writes `dev.modelPreferences`
 * (rows/revision), eliminating any GET/PUT overwrite race.
 */
const syncTeamCatalog = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string,
  actorId: string,
  discovery: DiscoverySnapshot,
): Promise<StoredDevModelCatalog> => {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${advisoryLockKey('catalog', organizationId, teamId)})`
    const existingRow = await tx.scopedSetting.findFirst({
      where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_CATALOG_SETTING_KEY },
      select: { id: true, value: true },
    })
    const existingCatalog = parseStoredCatalog(existingRow?.value)
    const { next, changed } = mergeCatalogSources(existingCatalog, discovery)
    if (!changed) return existingCatalog

    if (existingRow) {
      await tx.scopedSetting.update({
        where: { id: existingRow.id },
        data: {
          value: next as unknown as Prisma.InputJsonObject,
          updatedByUserId: actorId,
        },
      })
    } else {
      await tx.scopedSetting.create({
        data: {
          organizationId,
          scope: 'team',
          teamId,
          key: DEV_MODEL_CATALOG_SETTING_KEY,
          value: next as unknown as Prisma.InputJsonObject,
          locked: false,
          updatedByUserId: actorId,
        },
      })
    }
    return next
  })
}

const normalizeRowsForSave = (rows: readonly DevModelPreferenceRow[]): DevModelPreferenceRow[] => {
  const presetByKey = new Map(DEV_MODEL_PRESET_DEFAULTS.map((p) => [p.presetKey, p]))
  return rows.map((row): DevModelPreferenceRow => {
    const preset = row.presetKey ? presetByKey.get(row.presetKey) : undefined
    const cleanedRow: DevModelPreferenceRow = {
      id: row.id.trim(),
      presetKey: preset ? preset.presetKey : row.presetKey ? row.presetKey.trim() : null,
      presetVersion: preset ? (row.presetVersion ?? DEV_MODEL_PREFERENCES_DEFAULTS_VERSION) : row.presetVersion,
      editedFromDefault: false,
      modelSlug: row.modelSlug.trim(),
      workTypeKey: row.workTypeKey,
      workTypeCustom: row.workTypeKey === null ? row.workTypeCustom.trim() : '',
      effort: row.effort ? row.effort.trim().toLowerCase() : null,
      maxEffort: row.maxEffort ? row.maxEffort.trim().toLowerCase() : null,
      notes: row.notes,
    }
    cleanedRow.editedFromDefault = preset ? !matchesDevModelPreset(cleanedRow, preset) : false
    return cleanedRow
  })
}

const authorizeTeamAccess = async (
  deps: DevModelPreferencesDeps,
  actor: AuthorizedActionContext,
): Promise<{ teamId: string; canManageTeam: boolean }> => {
  try {
    const scope = await resolveSelectedTeamManagement(deps.prisma, actor, {
      assuranceResolver: deps.uoaAssuranceResolver,
    })
    return { teamId: scope.teamId, canManageTeam: scope.canManageTeam }
  } catch (error) {
    if (error instanceof SelectedTeamManagementError) {
      if (error.code === 'TEAM_NOT_FOUND') {
        throw new DevModelPreferencesError('NOT_FOUND', 404, error.message)
      }
      if (error.code === 'TEAM_REQUIRED') {
        throw new DevModelPreferencesError('TEAM_REQUIRED', 400, error.message)
      }
      throw new DevModelPreferencesError('FORBIDDEN', error.status, error.message)
    }
    throw error
  }
}

const toResponse = (
  stored: StoredDevModelPreferences,
  persistedCatalog: StoredDevModelCatalog,
  discovery: DiscoverySnapshot,
  canEdit: boolean,
  displayCatalog: StoredDevModelCatalog = persistedCatalog,
): DevModelPreferencesResponse => {
  // Compile from persisted catalog evidence independent of live online/offline state so
  // REST/page preview and worker prompt injection are byte-identical and offline-invariant.
  const { bySlug } = aggregateCatalogModels(persistedCatalog.sources)
  const { available } = aggregateCatalogModels(displayCatalog.sources, discovery.onlineSourceIds)
  const compiled = compileDevModelPreferencesPrompt(stored.rows, bySlug)
  const showUpgrade = Boolean(
    stored.lastUpgradeSummary
    && stored.lastUpgradeSummary.upgradedKeys.length > 0
    && stored.dismissedUpgradeVersion !== stored.lastUpgradeSummary.toVersion,
  )
  return DevModelPreferencesResponseSchema.parse({
    revision: stored.revision,
    defaultsVersion: Math.max(1, stored.defaultsVersion),
    canEdit,
    connectedComputers: discovery.connectedComputers,
    onlineComputers: discovery.onlineComputers,
    discoveryIncomplete: discovery.incomplete,
    availableModels: available,
    rows: stored.rows,
    deletedPresetKeys: stored.deletedPresetKeys,
    upgradeNotice: showUpgrade ? stored.lastUpgradeSummary : null,
    compiled,
  })
}

export const readDevModelPreferences = async (
  deps: DevModelPreferencesDeps,
  actor: AuthorizedActionContext,
  options: { discover?: typeof discoverTeamDevModels; persistCatalog?: boolean } = {},
): Promise<DevModelPreferencesResponse> => {
  const access = await authorizeTeamAccess(deps, actor)
  const organizationId = actor.tenant.organizationId
  const teamId = access.teamId
  const discover = options.discover ?? discoverTeamDevModels

  const discovery = await discover(deps, actor, teamId)
  // Sync ONLY the separate catalog key when permitted (never touches `dev.modelPreferences` rows/revision).
  let persistedCatalog: StoredDevModelCatalog
  let displayCatalog: StoredDevModelCatalog
  if (options.persistCatalog === false) {
    const existingCatalogRow = await deps.prisma.scopedSetting.findFirst({
      where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_CATALOG_SETTING_KEY },
      select: { value: true },
    })
    persistedCatalog = parseStoredCatalog(existingCatalogRow?.value)
    displayCatalog = mergeCatalogSources(persistedCatalog, discovery).next
  } else {
    persistedCatalog = await syncTeamCatalog(deps.prisma, organizationId, teamId, actor.actor.actorId, discovery)
    displayCatalog = persistedCatalog
  }

  const row = await deps.prisma.scopedSetting.findFirst({
    where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
    select: { value: true },
  })
  const stored = parseStoredPreferences(row?.value)
  const { state: effective } = applyDevModelDefaultsUpgrade(stored)
  return toResponse(effective, persistedCatalog, discovery, access.canManageTeam, displayCatalog)
}

export const writeDevModelPreferences = async (
  deps: DevModelPreferencesDeps,
  actor: AuthorizedActionContext,
  input: DevModelPreferencesUpdateBody,
  options: { discover?: typeof discoverTeamDevModels } = {},
): Promise<DevModelPreferencesResponse> => {
  const access = await authorizeTeamAccess(deps, actor)
  if (!access.canManageTeam) {
    throw new DevModelPreferencesError(
      'FORBIDDEN',
      403,
      'Only people who manage this team can change Dev model preferences.',
    )
  }
  const organizationId = actor.tenant.organizationId
  const teamId = access.teamId
  const discover = options.discover ?? discoverTeamDevModels
  const discovery = await discover(deps, actor, teamId)
  const catalog = await syncTeamCatalog(deps.prisma, organizationId, teamId, actor.actor.actorId, discovery)

  return deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${advisoryLockKey('prefs', organizationId, teamId)})`
    const existingRow = await tx.scopedSetting.findFirst({
      where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
      select: { id: true, value: true },
    })
    const { state: current } = applyDevModelDefaultsUpgrade(parseStoredPreferences(existingRow?.value))
    if (input.expectedRevision !== current.revision) {
      throw new DevModelPreferencesError(
        'CONFLICT',
        409,
        'Dev model preferences were updated by someone else.',
        toResponse(current, catalog, discovery, true),
      )
    }

    let nextRows = current.rows
    let nextDeleted = current.deletedPresetKeys
    let nextUpgradeSummary = current.lastUpgradeSummary
    let nextDismissed = current.dismissedUpgradeVersion

    if (input.resetToDefaults) {
      const defaults = createDefaultDevModelRows(DEV_MODEL_PREFERENCES_DEFAULTS_VERSION)
      const keptCustom = input.resetToDefaults.removeCustomRows
        ? []
        : current.rows.filter((row) => row.presetKey === null)
      if (defaults.length + keptCustom.length > DEV_MODEL_PREFERENCES_MAX_ROWS) {
        throw new DevModelPreferencesError(
          'VALIDATION_ERROR',
          400,
          `Resetting defaults while keeping ${keptCustom.length} custom rows exceeds the `
            + `${DEV_MODEL_PREFERENCES_MAX_ROWS}-row limit. Remove custom rows or delete some rows first.`,
        )
      }
      nextRows = [...defaults, ...keptCustom]
      nextDeleted = []
      nextUpgradeSummary = null
      nextDismissed = DEV_MODEL_PREFERENCES_DEFAULTS_VERSION
    } else if (input.rows !== undefined) {
      nextRows = normalizeRowsForSave(input.rows)
      nextDeleted = deriveDeletedPresetKeys(current.rows, current.deletedPresetKeys, nextRows)
    }

    if (input.dismissUpgradeNotice) {
      nextDismissed = Math.max(1, current.defaultsVersion)
    }

    // Validate the complete next stored state AND final response BEFORE committing.
    const nextStored = StoredDevModelPreferencesSchema.parse({
      revision: current.revision + 1,
      defaultsVersion: DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
      deletedPresetKeys: nextDeleted,
      dismissedUpgradeVersion: nextDismissed,
      lastUpgradeSummary: nextUpgradeSummary,
      rows: nextRows,
    })
    const response = toResponse(nextStored, catalog, discovery, true)

    if (existingRow) {
      await tx.scopedSetting.update({
        where: { id: existingRow.id },
        data: {
          value: nextStored as unknown as Prisma.InputJsonObject,
          updatedByUserId: actor.actor.actorId,
        },
      })
    } else {
      await tx.scopedSetting.create({
        data: {
          organizationId,
          scope: 'team',
          teamId,
          key: DEV_MODEL_PREFERENCES_SETTING_KEY,
          value: nextStored as unknown as Prisma.InputJsonObject,
          locked: false,
          updatedByUserId: actor.actor.actorId,
        },
      })
    }

    await emitAuditEvent(tx as unknown as PrismaClient, {
      actorContext: actor,
      action: 'setting.scoped.written',
      resourceType: 'scoped_setting',
      resourceId: DEV_MODEL_PREFERENCES_SETTING_KEY,
      outcome: 'success',
      metadata: {
        key: DEV_MODEL_PREFERENCES_SETTING_KEY,
        scope: 'team',
        teamId,
        revision: nextStored.revision,
        rowCount: nextStored.rows.length,
        resetToDefaults: Boolean(input.resetToDefaults),
      },
    })

    return response
  })
}
