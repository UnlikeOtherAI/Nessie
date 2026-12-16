import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput, UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  applyDevModelDefaultsUpgrade,
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  createDefaultStoredDevModelPreferences,
  DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
  DEV_MODEL_PREFERENCES_SETTING_KEY,
  DEV_MODEL_PRESET_DEFAULTS,
  DevModelPreferencesResponseSchema,
  matchesDevModelPreset,
  StoredDevModelPreferencesSchema,
  type DevModelAvailable,
  type DevModelLastKnown,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
  type DevModelPreferencesUpdateBody,
  type StoredDevModelPreferences,
} from '@nessie/schemas/dev-model-preferences'
import { resolveSelectedTeamManagement, SelectedTeamManagementError } from '@nessie/team-admin'

import { emitAuditEvent } from './audit.js'
import {
  discoverTeamDevModels,
  type DiscoveredEntry,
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
    readonly code: 'FORBIDDEN' | 'CONFLICT' | 'TEAM_REQUIRED' | 'NOT_FOUND',
    readonly status: number,
    message: string,
    readonly current?: DevModelPreferencesResponse,
  ) {
    super(message)
  }
}

const advisoryLockKey = (organizationId: string, teamId: string): bigint => {
  const hash = createHash('sha256')
    .update(`dev.modelPreferences:${organizationId}:${teamId}`)
    .digest()
  return hash.readBigInt64BE(0)
}

const mergeLastKnownModels = (
  existing: Record<string, DevModelLastKnown>,
  live: Map<string, DiscoveredEntry>,
): { merged: Record<string, DevModelLastKnown>; changed: boolean } => {
  const merged: Record<string, DevModelLastKnown> = { ...existing }
  let changed = false
  for (const entry of live.values()) {
    const prev = merged[entry.slug]
    const next: DevModelLastKnown = {
      slug: entry.slug,
      displayName: entry.displayName,
      vendor: entry.vendor,
      kind: entry.kind,
      efforts: entry.efforts,
      lastSeenAt: entry.lastSeenAt,
      ...(entry.where ? { where: entry.where } : {}),
    }
    if (!prev
      || prev.displayName !== next.displayName
      || prev.vendor !== next.vendor
      || prev.kind !== next.kind
      || prev.where !== next.where
      || prev.efforts.join(',') !== next.efforts.join(',')
      || (entry.onlineSources.size > 0 && prev.lastSeenAt !== next.lastSeenAt)) {
      merged[entry.slug] = next
      changed = true
    }
  }
  return { merged, changed }
}

const buildAvailableModels = (
  lastKnown: Record<string, DevModelLastKnown>,
  live: Map<string, DiscoveredEntry>,
): DevModelAvailable[] => {
  const items: DevModelAvailable[] = []
  for (const model of Object.values(lastKnown)) {
    const onlineCount = live.get(model.slug)?.onlineSources.size ?? 0
    items.push({
      ...model,
      onlineComputers: onlineCount,
      online: onlineCount > 0,
    })
  }
  items.sort((a, b) => Number(b.online) - Number(a.online)
    || a.vendor.localeCompare(b.vendor)
    || a.displayName.localeCompare(b.displayName))
  return items
}

const parseStoredOrDefault = (raw: Prisma.JsonValue | null | undefined): StoredDevModelPreferences => {
  const parsed = StoredDevModelPreferencesSchema.safeParse(raw)
  return parsed.success ? parsed.data : createDefaultStoredDevModelPreferences()
}

const normalizeRowsForSave = (rows: readonly DevModelPreferenceRow[]): {
  rows: DevModelPreferenceRow[]
  deletedPresetKeys: string[]
} => {
  const presetByKey = new Map(DEV_MODEL_PRESET_DEFAULTS.map((p) => [p.presetKey, p]))
  const presentPresets = new Set<string>()
  const normalized = rows.map((row): DevModelPreferenceRow => {
    const preset = row.presetKey ? presetByKey.get(row.presetKey) : undefined
    if (preset) presentPresets.add(preset.presetKey)
    const cleanedRow: DevModelPreferenceRow = {
      id: row.id.trim(),
      presetKey: preset ? preset.presetKey : null,
      presetVersion: preset ? (row.presetVersion ?? DEV_MODEL_PREFERENCES_DEFAULTS_VERSION) : null,
      editedFromDefault: false,
      modelSlug: row.modelSlug.trim().slice(0, 120),
      workTypeKey: row.workTypeKey,
      workTypeCustom: row.workTypeKey ? '' : row.workTypeCustom.trim().slice(0, 120),
      effort: row.effort ? row.effort.trim().slice(0, 64) : null,
      maxEffort: row.maxEffort ? row.maxEffort.trim().slice(0, 64) : null,
      notes: row.notes.slice(0, 280),
    }
    cleanedRow.editedFromDefault = preset ? !matchesDevModelPreset(cleanedRow, preset) : false
    return cleanedRow
  })
  const deletedPresetKeys = DEV_MODEL_PRESET_DEFAULTS
    .map((p) => p.presetKey)
    .filter((key) => !presentPresets.has(key))
  return { rows: normalized, deletedPresetKeys }
}

const toResponse = (
  state: StoredDevModelPreferences,
  discovery: DiscoverySnapshot,
  canEdit: boolean,
): DevModelPreferencesResponse => {
  const { merged } = mergeLastKnownModels(state.lastKnownModels, discovery.live)
  const upgradeNotice = state.lastUpgradeSummary
    && state.dismissedUpgradeVersion !== state.lastUpgradeSummary.toVersion
    ? state.lastUpgradeSummary
    : null
  return DevModelPreferencesResponseSchema.parse({
    revision: state.revision,
    defaultsVersion: state.defaultsVersion,
    canEdit,
    connectedComputers: discovery.connectedComputers,
    onlineComputers: discovery.onlineComputers,
    availableModels: buildAvailableModels(merged, discovery.live),
    rows: state.rows,
    deletedPresetKeys: state.deletedPresetKeys,
    upgradeNotice,
    compiled: compileDevModelPreferencesPrompt(state.rows, merged),
  })
}

const authorizeTeamAccess = async (deps: DevModelPreferencesDeps, actor: AuthorizedActionContext) => {
  try {
    const access = await resolveSelectedTeamManagement(deps.prisma, actor, {
      assuranceResolver: deps.uoaAssuranceResolver,
    })
    if (!access.isTeamMember && !access.canManageTeam && !access.canManageOrganization) {
      throw new DevModelPreferencesError('FORBIDDEN', 403, 'Selected team membership is required.')
    }
    return access
  } catch (error) {
    if (error instanceof SelectedTeamManagementError) {
      throw new DevModelPreferencesError(error.code, error.status, error.message)
    }
    throw error
  }
}

export const readDevModelPreferences = async (
  deps: DevModelPreferencesDeps,
  actor: AuthorizedActionContext,
  options: { discover?: typeof discoverTeamDevModels } = {},
): Promise<DevModelPreferencesResponse> => {
  const access = await authorizeTeamAccess(deps, actor)
  const organizationId = actor.tenant.organizationId
  const teamId = access.teamId
  const discover = options.discover ?? discoverTeamDevModels
  const [row, discovery] = await Promise.all([
    deps.prisma.scopedSetting.findFirst({
      where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
      select: { id: true, value: true },
    }),
    discover(deps, actor, teamId),
  ])

  const parsed = parseStoredOrDefault(row?.value)
  const { state: upgraded, upgradedKeys } = applyDevModelDefaultsUpgrade(parsed)
  const { merged, changed } = mergeLastKnownModels(upgraded.lastKnownModels, discovery.live)
  const effective: StoredDevModelPreferences = { ...upgraded, lastKnownModels: merged }

  // Persist upgraded defaults or newly observed model effort catalogs without bumping revision.
  if (row && (changed || upgradedKeys.length > 0)) {
    await deps.prisma.scopedSetting.update({
      where: { id: row.id },
      data: { value: effective as unknown as Prisma.InputJsonObject },
    }).catch(() => undefined)
  }

  return toResponse(effective, discovery, access.canManageTeam)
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

  const saved = await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${advisoryLockKey(organizationId, teamId)})`
    const existingRow = await tx.scopedSetting.findFirst({
      where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_PREFERENCES_SETTING_KEY },
      select: { id: true, value: true },
    })
    const { state: current } = applyDevModelDefaultsUpgrade(parseStoredOrDefault(existingRow?.value))
    if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
      throw new DevModelPreferencesError(
        'CONFLICT',
        409,
        'Dev model preferences were updated by someone else.',
        toResponse(current, discovery, true),
      )
    }

    const { merged } = mergeLastKnownModels(current.lastKnownModels, discovery.live)
    let nextRows = current.rows
    let nextDeleted = current.deletedPresetKeys
    let nextUpgradeSummary = current.lastUpgradeSummary
    let nextDismissed = current.dismissedUpgradeVersion

    if (input.resetToDefaults) {
      const defaults = createDefaultDevModelRows(DEV_MODEL_PREFERENCES_DEFAULTS_VERSION)
      const keptCustom = input.resetToDefaults.removeCustomRows
        ? []
        : current.rows.filter((row) => row.presetKey === null)
      nextRows = [...defaults, ...keptCustom]
      nextDeleted = []
      nextUpgradeSummary = null
      nextDismissed = DEV_MODEL_PREFERENCES_DEFAULTS_VERSION
    } else if (input.rows !== undefined) {
      const normalized = normalizeRowsForSave(input.rows)
      nextRows = normalized.rows
      nextDeleted = input.deletedPresetKeys ?? normalized.deletedPresetKeys
    }

    if (input.dismissUpgradeNotice) {
      nextDismissed = current.defaultsVersion
    }

    const nextStored: StoredDevModelPreferences = {
      revision: current.revision + 1,
      defaultsVersion: DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
      deletedPresetKeys: nextDeleted,
      dismissedUpgradeVersion: nextDismissed,
      lastUpgradeSummary: nextUpgradeSummary,
      rows: nextRows,
      lastKnownModels: merged,
    }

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

    return nextStored
  })

  return toResponse(saved, discovery, true)
}
