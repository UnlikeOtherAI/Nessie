import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput, UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  aggregateCatalogModels,
  applyDevModelDefaultsUpgrade,
  cleanDevModelPreferenceText,
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  createDefaultStoredDevModelPreferences,
  deriveDeletedPresetKeys,
  DEV_MODEL_CATALOG_SETTING_KEY,
  DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
  DEV_MODEL_PREFERENCES_MAX_ROWS,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
  DEV_MODEL_PRESET_DEFAULTS,
  DEV_MODEL_PROMPT_INTRO,
  DevModelPreferenceWriteRowSchema,
  DevModelPreferencesResponseSchema,
  matchesDevModelPreset,
  StoredDevModelPreferencesSchema,
  validateDevModelRowEfforts,
  type DevModelDroppedRow,
  type DevModelLastKnown,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
  type DevModelPreferencesUpdateBody,
  type StoredDevModelCatalog,
  type StoredDevModelPreferences,
} from '@nessie/schemas/dev-model-preferences'
import { resolveSelectedTeamManagement, SelectedTeamManagementError } from '@nessie/team-admin'

import { emitAuditEvent } from './audit.js'
import {
  devModelAdvisoryLockKey,
  mergeCatalogSources,
  parseStoredCatalog,
  syncTeamCatalog,
} from './dev-model-catalog-store.js'
import {
  discoverTeamDevModels,
  type DiscoverySnapshot,
} from './dev-model-discovery.js'

export { discoverTeamDevModels, mergeCatalogSources, type DiscoverySnapshot }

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

const extractStoredRevision = (raw: unknown): number => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0
  const rev = (raw as { revision?: unknown }).revision
  return typeof rev === 'number' && Number.isInteger(rev) && rev >= 0 ? rev : 0
}

type ParsedStoredPreferences =
  | { ok: true; state: StoredDevModelPreferences }
  | { ok: false; revision: number }

const parseStoredPreferencesState = (raw: unknown): ParsedStoredPreferences => {
  if (raw === undefined || raw === null) return { ok: true, state: createDefaultStoredDevModelPreferences() }
  const parsed = StoredDevModelPreferencesSchema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, revision: extractStoredRevision(raw) }
  }
  return { ok: true, state: parsed.data }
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
      modelSlug: cleanDevModelPreferenceText(row.modelSlug),
      workTypeKey: row.workTypeKey,
      workTypeCustom: row.workTypeKey === null ? cleanDevModelPreferenceText(row.workTypeCustom) : '',
      effort: row.effort ? row.effort.trim().toLowerCase() : null,
      maxEffort: row.maxEffort ? row.maxEffort.trim().toLowerCase() : null,
      notes: row.notes,
    }
    cleanedRow.editedFromDefault = preset ? !matchesDevModelPreset(cleanedRow, preset) : false
    return cleanedRow
  })
}

export const decollideKeptCustomRows = (
  defaults: readonly DevModelPreferenceRow[],
  customRows: readonly DevModelPreferenceRow[],
): DevModelPreferenceRow[] => {
  const usedIds = new Set(defaults.map((row) => row.id))
  return customRows.map((row, index) => {
    let id = row.id.trim()
    if (!id || id.startsWith('preset:') || usedIds.has(id)) {
      let suffix = 0
      do {
        const digest = createHash('sha256')
          .update(`${id}:${index}:${suffix}`)
          .digest('hex')
          .slice(0, 8)
        id = `custom:reset-${index}-${digest}`
        suffix += 1
      } while (usedIds.has(id))
    }
    usedIds.add(id)
    return id === row.id ? row : { ...row, id }
  })
}

const droppedRowReasonCodeFromEffortError = (
  effortError: string,
): DevModelDroppedRow['reasonCode'] => {
  if (effortError.includes('requires a primary effort')) return 'max_effort_requires_effort'
  if (effortError.includes('strictly higher')) return 'invalid_effort_range'
  if (effortError.includes('is not offered')) return 'effort_not_offered'
  return 'invalid_row'
}

const droppedRowReasonCodeFromIssue = (
  path: readonly (string | number)[],
  reason: string,
): DevModelDroppedRow['reasonCode'] => {
  const field = path[0]
  if (field === 'modelSlug') return 'missing_model'
  if (field === 'workTypeKey' || field === 'workTypeCustom') return 'missing_work_type'
  // The row schema already compares the two efforts, so its message names the same faults as the catalogue check.
  return droppedRowReasonCodeFromEffortError(reason)
}

export const sanitizeRetainedCustomRows = (
  defaults: readonly DevModelPreferenceRow[],
  customRows: readonly DevModelPreferenceRow[],
  catalogBySlug: Readonly<Record<string, Pick<DevModelLastKnown, 'efforts'>>>,
): { kept: DevModelPreferenceRow[]; dropped: DevModelDroppedRow[] } => {
  const decollided = decollideKeptCustomRows(defaults, customRows)
  const kept: DevModelPreferenceRow[] = []
  const dropped: DevModelDroppedRow[] = []
  for (const rawRow of decollided) {
    const normalized = normalizeRowsForSave([rawRow])[0]!
    const rowSummary = {
      modelSlug: normalized.modelSlug.slice(0, 160),
      workTypeKey: normalized.workTypeKey,
      workTypeCustom: normalized.workTypeCustom.slice(0, 80),
    }
    const parsed = DevModelPreferenceWriteRowSchema.safeParse(normalized)
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]
      const reason = firstIssue?.message ?? 'Invalid custom row.'
      dropped.push({
        id: rawRow.id,
        reasonCode: droppedRowReasonCodeFromIssue(firstIssue?.path ?? [], reason),
        reason: reason.slice(0, 200),
        ...rowSummary,
      })
      continue
    }
    const effortError = validateDevModelRowEfforts([parsed.data], catalogBySlug)
    if (effortError) {
      dropped.push({
        id: rawRow.id,
        reasonCode: droppedRowReasonCodeFromEffortError(effortError),
        reason: effortError.slice(0, 200),
        ...rowSummary,
      })
      continue
    }
    kept.push(parsed.data)
  }
  return { kept, dropped }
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
      if (error.code === 'NOT_FOUND') {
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
  effectiveCatalog: StoredDevModelCatalog,
  discovery: DiscoverySnapshot,
  canEdit: boolean,
  droppedCustomRows?: DevModelDroppedRow[],
): DevModelPreferencesResponse => {
  // Compile from the pruned catalog evidence independent of live online/offline state so
  // REST/MCP/page preview and worker prompt injection are byte-identical and offline-invariant.
  const { bySlug } = aggregateCatalogModels(effectiveCatalog.sources)
  const { available } = aggregateCatalogModels(effectiveCatalog.sources, discovery.onlineSourceIds)
  const compiled = compileDevModelPreferencesPrompt(stored.rows, bySlug)
  const showUpgrade = Boolean(
    stored.lastUpgradeSummary
    && stored.lastUpgradeSummary.upgradedKeys.length > 0
    && stored.dismissedUpgradeVersion !== stored.lastUpgradeSummary.toVersion,
  )
  return DevModelPreferencesResponseSchema.parse({
    revision: stored.revision,
    defaultsVersion: Math.max(1, stored.defaultsVersion),
    corrupt: false,
    canEdit,
    connectedComputers: discovery.connectedComputers,
    onlineComputers: discovery.onlineComputers,
    discoveryIncomplete: discovery.incomplete,
    availableModels: available,
    catalogModels: bySlug,
    rows: stored.rows,
    deletedPresetKeys: stored.deletedPresetKeys,
    upgradeNotice: showUpgrade ? stored.lastUpgradeSummary : null,
    ...(droppedCustomRows && droppedCustomRows.length > 0 ? { droppedCustomRows } : {}),
    compiled,
  })
}

const toCorruptResponse = (
  revision: number,
  effectiveCatalog: StoredDevModelCatalog,
  discovery: DiscoverySnapshot,
  canEdit: boolean,
): DevModelPreferencesResponse => {
  const { bySlug } = aggregateCatalogModels(effectiveCatalog.sources)
  const { available } = aggregateCatalogModels(effectiveCatalog.sources, discovery.onlineSourceIds)
  return DevModelPreferencesResponseSchema.parse({
    revision,
    defaultsVersion: DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
    corrupt: true,
    canEdit,
    connectedComputers: discovery.connectedComputers,
    onlineComputers: discovery.onlineComputers,
    discoveryIncomplete: discovery.incomplete,
    availableModels: available,
    catalogModels: bySlug,
    rows: [],
    deletedPresetKeys: [],
    upgradeNotice: null,
    compiled: { intro: [...DEV_MODEL_PROMPT_INTRO], prompt: '', rows: [] },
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
  const readOnly = options.persistCatalog === false

  const discovery = await discover(deps, actor, teamId, new Date(), { readOnly })
  // Sync ONLY the separate catalog key when permitted (never touches `dev.modelPreferences` rows/revision).
  // In read-only mode (MCP _get), compile & present from the freshly pruned catalog without writing DB.
  let effectiveCatalog: StoredDevModelCatalog
  if (readOnly) {
    const existingCatalogRow = await deps.prisma.scopedSetting.findFirst({
      where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_CATALOG_SETTING_KEY },
      select: { value: true },
    })
    const persistedCatalog = parseStoredCatalog(existingCatalogRow?.value)
    effectiveCatalog = mergeCatalogSources(persistedCatalog, discovery).next
  } else {
    effectiveCatalog = await syncTeamCatalog(deps.prisma, organizationId, teamId, actor.actor.actorId, discovery)
  }

  const row = await deps.prisma.scopedSetting.findFirst({
    where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
    select: { value: true },
  })
  const parsed = parseStoredPreferencesState(row?.value)
  if (!parsed.ok) {
    console.warn('[dev-model-preferences] Stored preferences failed validation; returning corrupt recovery state.', {
      organizationId,
      teamId,
      storedRevision: parsed.revision,
    })
    return toCorruptResponse(parsed.revision, effectiveCatalog, discovery, access.canManageTeam)
  }
  const { state: effective } = applyDevModelDefaultsUpgrade(parsed.state)
  return toResponse(effective, effectiveCatalog, discovery, access.canManageTeam)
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
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${devModelAdvisoryLockKey('prefs', organizationId, teamId)})`
    const existingRow = await tx.scopedSetting.findFirst({
      where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
      select: { id: true, value: true },
    })
    const parsed = parseStoredPreferencesState(existingRow?.value)

    let nextStored: StoredDevModelPreferences
    let recoveredFromCorrupt = false
    let droppedCustomRows: DevModelDroppedRow[] = []

    if (!parsed.ok) {
      const corruptView = toCorruptResponse(parsed.revision, catalog, discovery, true)
      if (!input.resetToDefaults) {
        throw new DevModelPreferencesError(
          'STORAGE_CORRUPT',
          409,
          'Stored Dev model preferences are corrupted. Reset to Nessie defaults to recover.',
          corruptView,
        )
      }
      if (input.expectedRevision !== parsed.revision) {
        throw new DevModelPreferencesError(
          'CONFLICT',
          409,
          'Dev model preferences were updated by someone else.',
          corruptView,
        )
      }
      recoveredFromCorrupt = true
      nextStored = StoredDevModelPreferencesSchema.parse({
        revision: parsed.revision + 1,
        defaultsVersion: DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
        deletedPresetKeys: [],
        dismissedUpgradeVersion: DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
        lastUpgradeSummary: null,
        rows: createDefaultDevModelRows(DEV_MODEL_PREFERENCES_DEFAULTS_VERSION),
      })
    } else {
      const { state: current } = applyDevModelDefaultsUpgrade(parsed.state)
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
        const { bySlug } = aggregateCatalogModels(catalog.sources)
        let keptCustom: DevModelPreferenceRow[] = []
        if (!input.resetToDefaults.removeCustomRows) {
          const sanitized = sanitizeRetainedCustomRows(
            defaults,
            current.rows.filter((row) => row.presetKey === null),
            bySlug,
          )
          keptCustom = sanitized.kept
          droppedCustomRows = sanitized.dropped
        }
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
        const { bySlug } = aggregateCatalogModels(catalog.sources)
        const effortError = validateDevModelRowEfforts(nextRows, bySlug, current.rows)
        if (effortError) {
          throw new DevModelPreferencesError('VALIDATION_ERROR', 400, effortError)
        }
        nextDeleted = deriveDeletedPresetKeys(current.rows, current.deletedPresetKeys, nextRows)
      }

      if (input.dismissUpgradeNotice) {
        nextDismissed = Math.max(1, current.defaultsVersion)
      }

      // Validate the complete next stored state BEFORE committing.
      nextStored = StoredDevModelPreferencesSchema.parse({
        revision: current.revision + 1,
        defaultsVersion: DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
        deletedPresetKeys: nextDeleted,
        dismissedUpgradeVersion: nextDismissed,
        lastUpgradeSummary: nextUpgradeSummary,
        rows: nextRows,
      })
    }

    const response = toResponse(nextStored, catalog, discovery, true, droppedCustomRows)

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
        ...(droppedCustomRows.length > 0
          ? { droppedCustomRowIds: droppedCustomRows.map((d) => d.id) }
          : {}),
        ...(recoveredFromCorrupt ? { recoveredFromCorrupt: true } : {}),
      },
    })

    return response
  })
}
