import { useMemo, useRef, type RefObject } from 'react'
import {
  DEV_MODEL_WORK_TYPE_PRESET_KEYS,
  effortForChangedModel,
  isValidDevModelEffortToken,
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
    const ensureEditable = () => {
      const state = ensureLive()
      if (!state.canEdit) throw new Error('Only people who manage this team can change Dev model preferences.')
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
          const input = (raw ?? {}) as Record<string, unknown>
          const modelSlug = typeof input.modelSlug === 'string' ? input.modelSlug.trim() : ''
          if (!modelSlug || modelSlug.length > 120) throw new Error('modelSlug must be 1-120 characters.')
          let workTypeKey: DevModelWorkTypePresetKey | null = null
          if (typeof input.workTypeKey === 'string') {
            if (!VALID_WORK_TYPE_KEYS.has(input.workTypeKey)) throw new Error('Unknown workTypeKey.')
            workTypeKey = input.workTypeKey as DevModelWorkTypePresetKey
          }
          const workTypeCustom = workTypeKey
            ? ''
            : (typeof input.workTypeCustom === 'string' ? input.workTypeCustom.trim() : '')
          if (!workTypeKey && !workTypeCustom) {
            throw new Error('Provide either workTypeKey or a non-empty workTypeCustom.')
          }
          const explicitEffort = parseOptionalEffort(input.effort, 'effort')
          const explicitMaxEffort = parseOptionalEffort(input.maxEffort, 'maxEffort')
          const modelLevels = s.knownBySlug[modelSlug]?.efforts ?? []
          const fallbackEffort = explicitEffort === undefined
            ? effortForChangedModel(null, null, modelLevels)
            : { effort: explicitEffort, maxEffort: explicitMaxEffort ?? null }
          const saved = await s.addRow({
            modelSlug,
            workTypeKey,
            workTypeCustom,
            effort: fallbackEffort.effort,
            maxEffort: explicitMaxEffort !== undefined ? explicitMaxEffort : fallbackEffort.maxEffort,
            notes: typeof input.notes === 'string' ? input.notes.slice(0, 280) : '',
          })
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

          const nextSlug = typeof input.modelSlug === 'string' ? input.modelSlug.trim() : undefined
          if (nextSlug !== undefined && (!nextSlug || nextSlug.length > 120)) {
            throw new Error('modelSlug must be 1-120 characters.')
          }
          const effort = parseOptionalEffort(input.effort, 'effort')
          const maxEffort = parseOptionalEffort(input.maxEffort, 'maxEffort')

          const patch: Parameters<DevModelPreferencesLiveSurface['updateRow']>[1] = {}
          if (nextSlug !== undefined) {
            patch.modelSlug = nextSlug
            if (effort === undefined && maxEffort === undefined && nextSlug !== existing.modelSlug) {
              const levels = s.knownBySlug[nextSlug]?.efforts ?? []
              const adapted = effortForChangedModel(existing.effort, existing.maxEffort, levels)
              patch.effort = adapted.effort
              patch.maxEffort = adapted.maxEffort
            }
          }
          if (typeof input.workTypeKey === 'string') {
            if (!VALID_WORK_TYPE_KEYS.has(input.workTypeKey)) throw new Error('Unknown workTypeKey.')
            patch.workTypeKey = input.workTypeKey as DevModelWorkTypePresetKey
            patch.workTypeCustom = ''
          } else if (typeof input.workTypeCustom === 'string') {
            const custom = input.workTypeCustom.trim()
            if (!custom) throw new Error('workTypeCustom must not be empty.')
            patch.workTypeKey = null
            patch.workTypeCustom = custom
          }
          if (effort !== undefined) patch.effort = effort
          if (maxEffort !== undefined) patch.maxEffort = maxEffort
          if (typeof input.notes === 'string') patch.notes = input.notes.slice(0, 280)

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
          const s = ensureEditable()
          const removeCustom = Boolean((raw as Record<string, unknown> | undefined)?.removeCustomRows)
          const saved = await s.resetDefaults(removeCustom)
          return { ok: true, revision: saved.revision, rowCount: saved.rows.length }
        },
      },
    ]
  }, [admitted, root])

  useSiteAgentCapabilities(root, definitions)
}
