import {
  compareEffortLevels,
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  DEV_MODEL_PRESET_DEFAULTS,
  effortForChangedModel,
  ownRecordLookup,
  type DevModelAvailable,
  type DevModelLastKnown,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
  type DevModelPreferencesUpdateBody,
  type DevModelUpgradeSummary,
} from '@nessie/schemas/dev-model-preferences'

export type DevModelPreferencesPatch = Omit<DevModelPreferencesUpdateBody, 'expectedRevision'>

export const newDevModelRowId = () =>
  `custom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export const fallbackCatalogFromAvailable = (
  available: readonly DevModelAvailable[],
): Record<string, DevModelLastKnown> =>
  Object.fromEntries(available.map((m) => [m.slug, {
    slug: m.slug,
    displayName: m.displayName,
    vendor: m.vendor,
    kind: m.kind,
    efforts: m.efforts,
    lastSeenAt: m.lastSeenAt,
    ...(m.where ? { where: m.where } : {}),
  }]))

export const selectCatalogForCompiler = (
  serverData: Pick<DevModelPreferencesResponse, 'availableModels' | 'catalogModels'> | undefined,
): Record<string, DevModelLastKnown> => {
  if (!serverData) return {}
  if (serverData.catalogModels && Object.keys(serverData.catalogModels).length > 0) {
    return serverData.catalogModels
  }
  return fallbackCatalogFromAvailable(serverData.availableModels)
}

export const buildFixtureSaveResponse = (input: {
  serverData: DevModelPreferencesResponse
  patch: DevModelPreferencesPatch
  currentRevision: number
  currentRows: readonly DevModelPreferenceRow[]
  catalogModels: Record<string, DevModelLastKnown>
  upgradeNotice: DevModelUpgradeSummary | null
}): DevModelPreferencesResponse => {
  const { serverData, patch, currentRevision, currentRows, catalogModels, upgradeNotice } = input
  const baseRows = patch.resetToDefaults
    ? [
      ...createDefaultDevModelRows(serverData.defaultsVersion ?? 1),
      ...(patch.resetToDefaults.removeCustomRows ? [] : currentRows.filter((r) => !r.presetKey)),
    ]
    : (patch.rows ?? [...currentRows])
  return {
    ...serverData,
    corrupt: false,
    revision: currentRevision + 1,
    rows: baseRows,
    catalogModels,
    upgradeNotice: patch.dismissUpgradeNotice ? null : upgradeNotice,
    compiled: compileDevModelPreferencesPrompt(baseRows, catalogModels),
  }
}

export const applyRowModelSelection = (
  rows: readonly DevModelPreferenceRow[],
  rowId: string,
  slug: string,
  knownBySlug: Readonly<Record<string, DevModelAvailable>>,
): { next: DevModelPreferenceRow[]; needsWorkType: boolean } => {
  const levels = ownRecordLookup(knownBySlug, slug)?.efforts ?? []
  let needsWorkType = false
  const next = rows.map((row) => {
    if (row.id !== rowId) return row
    const nextEffort = effortForChangedModel(row.effort, row.maxEffort, levels)
    if (row.workTypeKey === null && row.workTypeCustom.trim().length === 0) needsWorkType = true
    return { ...row, modelSlug: slug, effort: nextEffort.effort, maxEffort: nextEffort.maxEffort }
  })
  return { next, needsWorkType }
}

export const applyRowEffortChange = (
  rows: readonly DevModelPreferenceRow[],
  rowId: string,
  effort: string,
  knownBySlug: Readonly<Record<string, DevModelAvailable>>,
): DevModelPreferenceRow[] =>
  rows.map((row) => {
    if (row.id !== rowId) return row
    const levels = ownRecordLookup(knownBySlug, row.modelSlug)?.efforts ?? []
    const cleanEffort = effort || null
    const keepMax = row.maxEffort && cleanEffort
      && levels.includes(row.maxEffort)
      && compareEffortLevels(row.maxEffort, cleanEffort, levels) > 0
    return { ...row, effort: cleanEffort, maxEffort: keepMax ? row.maxEffort : null }
  })

export const applyRowStaleEffortFix = (
  rows: readonly DevModelPreferenceRow[],
  rowId: string,
  knownBySlug: Readonly<Record<string, DevModelAvailable>>,
): DevModelPreferenceRow[] =>
  rows.map((row) => {
    if (row.id !== rowId) return row
    const levels = ownRecordLookup(knownBySlug, row.modelSlug)?.efforts ?? []
    if (levels.length === 0) return { ...row, effort: null, maxEffort: null }
    const effort = row.effort && levels.includes(row.effort) ? row.effort : levels.at(-1)!
    const maxEffort = row.maxEffort && levels.includes(row.maxEffort)
      && compareEffortLevels(row.maxEffort, effort, levels) > 0
      ? row.maxEffort : null
    return { ...row, effort, maxEffort }
  })

export const applyRowPresetReset = (
  rows: readonly DevModelPreferenceRow[],
  rowId: string,
): DevModelPreferenceRow[] | null => {
  const target = rows.find((r) => r.id === rowId)
  if (!target?.presetKey) return null
  const preset = DEV_MODEL_PRESET_DEFAULTS.find((p) => p.presetKey === target.presetKey)
  if (!preset) return null
  return rows.map((row) => (row.id === rowId ? {
    ...row,
    editedFromDefault: false,
    modelSlug: preset.modelSlug,
    workTypeKey: preset.workTypeKey,
    workTypeCustom: '',
    effort: preset.effort,
    maxEffort: preset.maxEffort,
    notes: preset.notes,
  } : row))
}

export const duplicateRowInList = (
  rows: readonly DevModelPreferenceRow[],
  rowId: string,
): DevModelPreferenceRow[] | null => {
  const idx = rows.findIndex((r) => r.id === rowId)
  if (idx < 0) return null
  const copy: DevModelPreferenceRow = {
    ...rows[idx]!,
    id: newDevModelRowId(),
    presetKey: null,
    presetVersion: null,
    editedFromDefault: false,
  }
  return [...rows.slice(0, idx + 1), copy, ...rows.slice(idx + 1)]
}
