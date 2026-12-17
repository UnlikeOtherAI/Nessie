import { useMemo, useRef, type RefObject } from 'react'
import {
  cleanDevModelPreferenceText,
  DEV_MODEL_WORK_TYPE_PRESET_KEYS,
  effortForChangedModel,
  isValidDevModelEffortToken,
  ownRecordLookup,
  validateDevModelRowEfforts,
  type CompiledDevModelPrompt,
  type DevModelAvailable,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
  type DevModelWorkTypePresetKey,
} from '@nessie/schemas/dev-model-preferences'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

import { useSiteAgentCapabilities } from '../../../../hooks/useSiteAgentCapabilities'
import { isCurrentTeamContent, readTeamContentContext } from '../../../../lib/team-content-context'

export type DevModelPreferencesLiveSurface = {
  canEdit: boolean
  corrupt: boolean
  revision: number
  rows: readonly DevModelPreferenceRow[]
  availableModels: readonly DevModelAvailable[]
  knownBySlug: Readonly<Record<string, DevModelAvailable>>
  compiled: CompiledDevModelPrompt
  addRow: (input: {
    modelSlug: string
    workTypeKey: DevModelWorkTypePresetKey | null
    workTypeCustom: string
    effort: string | null
    maxEffort: string | null
    notes: string
  }) => Promise<DevModelPreferencesResponse>
  updateRow: (rowId: string, patch: {
    modelSlug?: string
    workTypeKey?: DevModelWorkTypePresetKey | null
    workTypeCustom?: string
    effort?: string | null
    maxEffort?: string | null
    notes?: string
  }) => Promise<DevModelPreferencesResponse>
  reorderRow: (rowId: string, toPriority: number) => Promise<DevModelPreferencesResponse>
  deleteRow: (rowId: string) => Promise<DevModelPreferencesResponse>
  resetDefaults: (removeCustomRows: boolean) => Promise<DevModelPreferencesResponse>
}

const VALID_WORK_TYPE_KEYS = new Set<string>(DEV_MODEL_WORK_TYPE_PRESET_KEYS)

const parseOptionalEffort = (raw: unknown, field: string): string | null | undefined => {
  if (raw === undefined) return undefined
  if (raw === null) return null
  if (typeof raw !== 'string') throw new Error(`${field} must be a string or null.`)
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return null
  if (!isValidDevModelEffortToken(trimmed)) {
    throw new Error(`${field} must be 1-32 lowercase letters, digits, hyphens, or underscores.`)
  }
  return trimmed
}

export const parseNormalizedVisibleText = (raw: unknown, field: string, maxLen: number): string => {
  if (typeof raw !== 'string') throw new Error(`${field} must be a string.`)
  const cleaned = cleanDevModelPreferenceText(raw)
  if (!cleaned || cleaned.length > maxLen) {
    throw new Error(`${field} must contain 1-${maxLen} visible characters.`)
  }
  return cleaned
}

export const validateAddRowToolInput = (
  raw: Record<string, unknown>,
  knownBySlug: Readonly<Record<string, DevModelAvailable>>,
) => {
  const modelSlug = parseNormalizedVisibleText(raw.modelSlug, 'modelSlug', 120)
  let workTypeKey: DevModelWorkTypePresetKey | null = null
  if (typeof raw.workTypeKey === 'string') {
    if (!VALID_WORK_TYPE_KEYS.has(raw.workTypeKey)) throw new Error('Unknown workTypeKey.')
    workTypeKey = raw.workTypeKey as DevModelWorkTypePresetKey
  }
  const workTypeCustom = workTypeKey
    ? ''
    : parseNormalizedVisibleText(raw.workTypeCustom, 'workTypeCustom', 120)
  const explicitEffort = parseOptionalEffort(raw.effort, 'effort')
  const explicitMaxEffort = parseOptionalEffort(raw.maxEffort, 'maxEffort')
  const modelLevels = ownRecordLookup(knownBySlug, modelSlug)?.efforts ?? []
  const fallbackEffort = explicitEffort === undefined
    ? effortForChangedModel(null, null, modelLevels)
    : { effort: explicitEffort, maxEffort: explicitMaxEffort ?? null }
  const effort = fallbackEffort.effort
  const maxEffort = explicitMaxEffort !== undefined ? explicitMaxEffort : fallbackEffort.maxEffort
  const effortError = validateDevModelRowEfforts(
    [{ id: 'new-row', modelSlug, effort, maxEffort }],
    knownBySlug,
  )
  if (effortError) throw new Error(effortError)
  return {
    modelSlug,
    workTypeKey,
    workTypeCustom,
    effort,
    maxEffort,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 280) : '',
  }
}

export const validateUpdateRowToolInput = (
  raw: Record<string, unknown>,
  existing: DevModelPreferenceRow,
  knownBySlug: Readonly<Record<string, DevModelAvailable>>,
) => {
  const nextSlug = raw.modelSlug !== undefined
    ? parseNormalizedVisibleText(raw.modelSlug, 'modelSlug', 120)
    : undefined
  const effort = parseOptionalEffort(raw.effort, 'effort')
  const maxEffort = parseOptionalEffort(raw.maxEffort, 'maxEffort')

  const patch: Parameters<DevModelPreferencesLiveSurface['updateRow']>[1] = {}
  if (nextSlug !== undefined) {
    patch.modelSlug = nextSlug
    if (effort === undefined && maxEffort === undefined && nextSlug !== existing.modelSlug) {
      const levels = ownRecordLookup(knownBySlug, nextSlug)?.efforts ?? []
      const adapted = effortForChangedModel(existing.effort, existing.maxEffort, levels)
      patch.effort = adapted.effort
      patch.maxEffort = adapted.maxEffort
    }
  }
  if (typeof raw.workTypeKey === 'string') {
    if (!VALID_WORK_TYPE_KEYS.has(raw.workTypeKey)) throw new Error('Unknown workTypeKey.')
    patch.workTypeKey = raw.workTypeKey as DevModelWorkTypePresetKey
    patch.workTypeCustom = ''
  } else if (raw.workTypeCustom !== undefined) {
    patch.workTypeKey = null
    patch.workTypeCustom = parseNormalizedVisibleText(raw.workTypeCustom, 'workTypeCustom', 120)
  }
  if (effort !== undefined) patch.effort = effort
  if (maxEffort !== undefined) patch.maxEffort = maxEffort
  if (typeof raw.notes === 'string') patch.notes = raw.notes.slice(0, 280)
  const mergedCandidate = {
    id: existing.id,
    modelSlug: patch.modelSlug ?? existing.modelSlug,
    effort: patch.effort !== undefined ? patch.effort : existing.effort,
    maxEffort: patch.maxEffort !== undefined ? patch.maxEffort : existing.maxEffort,
  }
  const effortError = validateDevModelRowEfforts([mergedCandidate], knownBySlug, [existing])
  if (effortError) throw new Error(effortError)
  return patch
}

export const formatResetDefaultsToolResult = (saved: DevModelPreferencesResponse) => ({
  ok: true as const,
  revision: saved.revision,
  rowCount: saved.rows.length,
  droppedCustomRows: saved.droppedCustomRows ?? [],
})

export const useDevModelPreferencesPageTools = (
  root: RefObject<HTMLElement | null>,
  live: DevModelPreferencesLiveSurface,
) => {
  const latest = useRef(live)
  latest.current = live
  const admitted = useRef(readTeamContentContext()).current

  const definitions = useMemo<SiteAgentCapabilityDefinition[]>(() => {
    const ensureLive = () => {
      if (!isCurrentTeamContent(admitted) || !root.current?.isConnected) {
        throw new Error('The Dev model preferences page is no longer active.')
      }
      return latest.current
    }
    const ensureEditable = (allowCorrupt = false) => {
      const state = ensureLive()
      if (!state.canEdit) throw new Error('Only people who manage this team can change Dev model preferences.')
      if (state.corrupt && !allowCorrupt) {
        throw new Error('Stored Dev model preferences are corrupted. Reset to Nessie defaults to recover.')
      }
      return state
    }

    return [
      {
        name: 'dev_model_preferences_read',
        description: 'Read the current team’s Dev model preferences, discovered models and compiled prompt preview.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        // Team-authored custom work types, slugs and notes are untrusted content.
        annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
        execute: async () => {
          const s = ensureLive()
          return {
            canEdit: s.canEdit,
            corrupt: s.corrupt,
            revision: s.revision,
            availableModels: s.availableModels,
            rows: s.rows,
            compiledPrompt: s.compiled.prompt,
          }
        },
      },
      {
        name: 'dev_model_preferences_add_row',
        description: 'Add a new row to the Dev model preferences table and save it.',
        inputSchema: {
          type: 'object',
          properties: {
            modelSlug: { type: 'string' },
            workTypeKey: { type: 'string', enum: [...DEV_MODEL_WORK_TYPE_PRESET_KEYS] },
            workTypeCustom: { type: 'string' },
            effort: { type: 'string' },
            maxEffort: { type: 'string' },
            notes: { type: 'string' },
          },
          required: ['modelSlug'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false },
        execute: async (raw) => {
          const s = ensureEditable()
          const validated = validateAddRowToolInput((raw ?? {}) as Record<string, unknown>, s.knownBySlug)
          const saved = await s.addRow(validated)
          return { ok: true, revision: saved.revision, rowCount: saved.rows.length }
        },
      },
      {
        name: 'dev_model_preferences_update_row',
        description: 'Update an existing row in the Dev model preferences table by rowId and save it.',
        inputSchema: {
          type: 'object',
          properties: {
            rowId: { type: 'string' },
            modelSlug: { type: 'string' },
            workTypeKey: { type: 'string', enum: [...DEV_MODEL_WORK_TYPE_PRESET_KEYS] },
            workTypeCustom: { type: 'string' },
            effort: { type: 'string' },
            maxEffort: { type: 'string' },
            notes: { type: 'string' },
          },
          required: ['rowId'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false },
        execute: async (raw) => {
          const s = ensureEditable()
          const input = (raw ?? {}) as Record<string, unknown>
          const rowId = typeof input.rowId === 'string' ? input.rowId.trim() : ''
          const existing = s.rows.find((r) => r.id === rowId)
          if (!existing) throw new Error('Row not found.')
          const patch = validateUpdateRowToolInput(input, existing, s.knownBySlug)
          const saved = await s.updateRow(rowId, patch)
          return { ok: true, revision: saved.revision, rowCount: saved.rows.length }
        },
      },
      {
        name: 'dev_model_preferences_reorder_row',
        description: 'Move a row to a 1-based priority position in the Dev model preferences table and save it.',
        inputSchema: {
          type: 'object',
          properties: {
            rowId: { type: 'string' },
            priority: { type: 'integer', minimum: 1 },
          },
          required: ['rowId', 'priority'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false },
        execute: async (raw) => {
          const s = ensureEditable()
          const input = (raw ?? {}) as Record<string, unknown>
          const rowId = typeof input.rowId === 'string' ? input.rowId.trim() : ''
          if (!s.rows.some((r) => r.id === rowId)) throw new Error('Row not found.')
          const priority = Number(input.priority)
          if (!Number.isInteger(priority) || priority < 1 || priority > s.rows.length) {
            throw new Error(`priority must be an integer between 1 and ${s.rows.length}.`)
          }
          const saved = await s.reorderRow(rowId, priority)
          return { ok: true, revision: saved.revision, rowCount: saved.rows.length }
        },
      },
      {
        name: 'dev_model_preferences_delete_row',
        description: 'Delete a row from the Dev model preferences table by rowId and save it.',
        inputSchema: {
          type: 'object',
          properties: { rowId: { type: 'string' } },
          required: ['rowId'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: true },
        execute: async (raw) => {
          const s = ensureEditable()
          const rowId = typeof (raw as Record<string, unknown> | undefined)?.rowId === 'string'
            ? String((raw as Record<string, unknown>).rowId).trim()
            : ''
          if (!s.rows.some((r) => r.id === rowId)) throw new Error('Row not found.')
          const saved = await s.deleteRow(rowId)
          return { ok: true, revision: saved.revision, rowCount: saved.rows.length }
        },
      },
      {
        name: 'dev_model_preferences_reset_defaults',
        description: 'Reset the Dev model preferences table to Nessie defaults and save it.',
        inputSchema: {
          type: 'object',
          properties: { removeCustomRows: { type: 'boolean' } },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: true },
        execute: async (raw) => {
          const s = ensureEditable(true)
          const removeCustom = Boolean((raw as Record<string, unknown> | undefined)?.removeCustomRows)
          const saved = await s.resetDefaults(removeCustom)
          return formatResetDefaultsToolResult(saved)
        },
      },
    ]
  }, [admitted, root])

  useSiteAgentCapabilities(root, definitions)
}
