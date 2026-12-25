import {
  DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
  type DevModelPreferenceRow,
  type DevModelUpgradeSummary,
  type DevModelWorkTypePresetKey,
  type StoredDevModelPreferences,
} from './dev-model-preferences.js'

export type DevModelPresetDefinition = {
  presetKey: string
  modelSlug: string
  workTypeKey: DevModelWorkTypePresetKey
  effort: string | null
  maxEffort: string | null
  notes: string
}

export const DEV_MODEL_PRESET_DEFAULTS: readonly DevModelPresetDefinition[] = [
  {
    presetKey: 'opus-daily',
    modelSlug: 'claude-opus-5-5',
    workTypeKey: 'daily_driver',
    effort: 'medium',
    maxEffort: null,
    notes: 'Long-running and complex work, and anything no other row covers.',
  },
  {
    presetKey: 'sol-coding',
    modelSlug: 'sol-6.2',
    workTypeKey: 'standard_coding',
    effort: 'medium',
    maxEffort: 'xhigh',
    notes: 'Features and fixes with a clear scope. Use the maximum effort after a failed check or a rejected review.',
  },
  {
    presetKey: 'sol-tiny',
    modelSlug: 'sol-6.2',
    workTypeKey: 'tiny_jobs',
    effort: 'low',
    maxEffort: null,
    notes: 'Renames, copy edits and one-file changes.',
  },
  {
    presetKey: 'astra-complex',
    modelSlug: 'astra-6.3',
    workTypeKey: 'complex_coding_architecture',
    effort: 'high',
    maxEffort: 'xhigh',
    notes: 'Complex coding and architecture. Cheaper than Fable; if it gets stuck, fall back to Fable.',
  },
  {
    presetKey: 'fable-ui',
    modelSlug: 'claude-fable-5-2',
    workTypeKey: 'ui_design',
    effort: 'medium',
    maxEffort: 'high',
    notes: 'UI design and mockups over mock data.',
  },
  {
    presetKey: 'fable-unblock',
    modelSlug: 'claude-fable-5-2',
    workTypeKey: 'getting_unstuck',
    effort: 'high',
    maxEffort: null,
    notes: 'Architecture and unblocking fallback when another model gets stuck.',
  },
  {
    presetKey: 'neon-perf',
    modelSlug: 'neon-4',
    workTypeKey: 'coding_performance',
    effort: 'high',
    maxEffort: null,
    notes: 'Generic coding and performance optimisation.',
  },
  {
    presetKey: 'luna-research',
    modelSlug: 'luna-6',
    workTypeKey: 'research',
    effort: 'low',
    maxEffort: 'medium',
    notes: 'Internet and swarm research.',
  },
  {
    presetKey: 'grok-review',
    modelSlug: 'grok',
    workTypeKey: 'review',
    effort: 'medium',
    maxEffort: 'high',
    notes: 'First reviewer. Enough alone for a small, reversible change with a clear scope.',
  },
  {
    presetKey: 'sol-review',
    modelSlug: 'sol-6.2',
    workTypeKey: 'review',
    effort: 'xhigh',
    maxEffort: null,
    notes: 'Second reviewer. Add for access, team boundaries, money, secrets, schemas or data, destructive or external '
      + 'effects, public contracts or unclear risk, or when the first reviewer is unsure or finds a serious defect.',
  },
]

export const createDefaultDevModelRows = (
  version = DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
  presets: readonly DevModelPresetDefinition[] = DEV_MODEL_PRESET_DEFAULTS,
): DevModelPreferenceRow[] => presets.map((preset) => ({
  id: `preset:${preset.presetKey}`,
  presetKey: preset.presetKey,
  presetVersion: version,
  editedFromDefault: false,
  modelSlug: preset.modelSlug,
  workTypeKey: preset.workTypeKey,
  workTypeCustom: '',
  effort: preset.effort,
  maxEffort: preset.maxEffort,
  notes: preset.notes,
}))

export const createDefaultStoredDevModelPreferences = (
  version = DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
  presets: readonly DevModelPresetDefinition[] = DEV_MODEL_PRESET_DEFAULTS,
): StoredDevModelPreferences => ({
  revision: 0,
  defaultsVersion: version,
  deletedPresetKeys: [],
  dismissedUpgradeVersion: null,
  lastUpgradeSummary: null,
  rows: createDefaultDevModelRows(version, presets),
})

export const matchesDevModelPreset = (
  row: Pick<DevModelPreferenceRow, 'modelSlug' | 'workTypeKey' | 'workTypeCustom' | 'effort' | 'maxEffort' | 'notes'>,
  preset: DevModelPresetDefinition,
): boolean =>
  row.modelSlug === preset.modelSlug
  && row.workTypeKey === preset.workTypeKey
  && row.workTypeCustom === ''
  && row.effort === preset.effort
  && row.maxEffort === preset.maxEffort
  && row.notes === preset.notes

export const devModelRowOrigin = (
  row: DevModelPreferenceRow,
  presets: readonly DevModelPresetDefinition[] = DEV_MODEL_PRESET_DEFAULTS,
): 'default' | 'edited' | 'custom' => {
  if (!row.presetKey) return 'custom'
  const preset = presets.find((item) => item.presetKey === row.presetKey)
  if (!preset) return 'edited'
  return matchesDevModelPreset(row, preset) ? 'default' : 'edited'
}

export const deriveDeletedPresetKeys = (
  previousRows: readonly DevModelPreferenceRow[],
  previousDeleted: readonly string[],
  nextRows: readonly DevModelPreferenceRow[],
  presets: readonly DevModelPresetDefinition[] = DEV_MODEL_PRESET_DEFAULTS,
): string[] => {
  const presentKeys = new Set(nextRows.map((row) => row.presetKey).filter((k): k is string => Boolean(k)))
  const deleted = new Set<string>()
  for (const key of previousDeleted) {
    if (!presentKeys.has(key)) deleted.add(key)
  }
  for (const row of previousRows) {
    if (row.presetKey && !presentKeys.has(row.presetKey)) deleted.add(row.presetKey)
  }
  for (const preset of presets) {
    if (!presentKeys.has(preset.presetKey)) deleted.add(preset.presetKey)
  }
  return [...deleted].sort()
}

export const applyDevModelDefaultsUpgrade = (
  stored: StoredDevModelPreferences,
  targetVersion = DEV_MODEL_PREFERENCES_DEFAULTS_VERSION,
  presets: readonly DevModelPresetDefinition[] = DEV_MODEL_PRESET_DEFAULTS,
): { state: StoredDevModelPreferences; upgradedKeys: string[] } => {
  if (stored.defaultsVersion >= targetVersion) return { state: stored, upgradedKeys: [] }
  const presetByKey = new Map(presets.map((preset) => [preset.presetKey, preset]))
  const deleted = new Set(stored.deletedPresetKeys)
  const upgradedKeys: string[] = []
  const seenPresetKeys = new Set<string>()
  const nextRows = stored.rows.map((row): DevModelPreferenceRow => {
    if (!row.presetKey) return row
    seenPresetKeys.add(row.presetKey)
    const target = presetByKey.get(row.presetKey)
    if (!target || row.editedFromDefault) return row
    const changed = !matchesDevModelPreset(row, target)
    if (changed) upgradedKeys.push(row.presetKey)
    return {
      ...row,
      presetVersion: targetVersion,
      editedFromDefault: false,
      modelSlug: target.modelSlug,
      workTypeKey: target.workTypeKey,
      workTypeCustom: '',
      effort: target.effort,
      maxEffort: target.maxEffort,
      notes: target.notes,
    }
  })
  for (const preset of presets) {
    if (seenPresetKeys.has(preset.presetKey) || deleted.has(preset.presetKey)) continue
    nextRows.push({
      id: `preset:${preset.presetKey}`,
      presetKey: preset.presetKey,
      presetVersion: targetVersion,
      editedFromDefault: false,
      modelSlug: preset.modelSlug,
      workTypeKey: preset.workTypeKey,
      workTypeCustom: '',
      effort: preset.effort,
      maxEffort: preset.maxEffort,
      notes: preset.notes,
    })
    upgradedKeys.push(preset.presetKey)
  }
  const summary: DevModelUpgradeSummary | null = upgradedKeys.length > 0
    ? { fromVersion: stored.defaultsVersion, toVersion: targetVersion, upgradedKeys }
    : stored.lastUpgradeSummary
  return {
    upgradedKeys,
    state: {
      ...stored,
      defaultsVersion: targetVersion,
      lastUpgradeSummary: summary,
      rows: nextRows,
    },
  }
}
