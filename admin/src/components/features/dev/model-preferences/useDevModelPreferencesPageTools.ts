import { useMemo, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import {
  DEV_MODEL_WORK_TYPE_PRESET_KEYS,
  type CompiledDevModelPrompt,
  type DevModelAvailable,
  type DevModelPreferenceRow,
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
  compiled: CompiledDevModelPrompt
  addRow: (input: {
    modelSlug: string
    workTypeKey: DevModelWorkTypePresetKey | null
    workTypeCustom: string
    effort: string | null
    maxEffort: string | null
    notes: string
  }) => Promise<void>
  updateRow: (rowId: string, patch: {
    modelSlug?: string
    workTypeKey?: DevModelWorkTypePresetKey | null
    workTypeCustom?: string
    effort?: string | null
    maxEffort?: string | null
    notes?: string
  }) => Promise<void>
  reorderRow: (rowId: string, toPriority: number) => Promise<void>
  deleteRow: (rowId: string) => Promise<void>
  resetDefaults: (removeCustomRows: boolean) => Promise<void>
}

const nextFrame = () => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))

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
        annotations: { readOnlyHint: true, untrustedContentHint: false, consequentialHint: false },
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
        description: 'Add a new row to the Dev model preferences table and save automatically.',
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
          const input = raw as Record<string, unknown>
          const workTypeKey = typeof input.workTypeKey === 'string'
            ? input.workTypeKey as DevModelWorkTypePresetKey : null
          await s.addRow({
            modelSlug: String(input.modelSlug ?? '').trim(),
            workTypeKey,
            workTypeCustom: workTypeKey ? '' : String(input.workTypeCustom ?? '').trim(),
            effort: typeof input.effort === 'string' && input.effort.trim() ? input.effort.trim() : null,
            maxEffort: typeof input.maxEffort === 'string' && input.maxEffort.trim() ? input.maxEffort.trim() : null,
            notes: typeof input.notes === 'string' ? input.notes : '',
          })
          await nextFrame()
          return { ok: true, rowCount: latest.current.rows.length }
        },
      },
      {
        name: 'dev_model_preferences_update_row',
        description: 'Update an existing row in the Dev model preferences table by rowId.',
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
          const input = raw as Record<string, unknown>
          const rowId = String(input.rowId ?? '')
          if (!s.rows.some((r) => r.id === rowId)) throw new Error('Row not found.')
          await s.updateRow(rowId, {
            ...(typeof input.modelSlug === 'string' ? { modelSlug: input.modelSlug.trim() } : {}),
            ...(typeof input.workTypeKey === 'string'
              ? { workTypeKey: input.workTypeKey as DevModelWorkTypePresetKey, workTypeCustom: '' }
              : typeof input.workTypeCustom === 'string'
                ? { workTypeKey: null, workTypeCustom: input.workTypeCustom.trim() }
                : {}),
            ...(typeof input.effort === 'string' ? { effort: input.effort.trim() || null } : {}),
            ...(typeof input.maxEffort === 'string' ? { maxEffort: input.maxEffort.trim() || null } : {}),
            ...(typeof input.notes === 'string' ? { notes: input.notes } : {}),
          })
          await nextFrame()
          return { ok: true }
        },
      },
      {
        name: 'dev_model_preferences_reorder_row',
        description: 'Move a row to a 1-based priority position in the Dev model preferences table.',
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
          const input = raw as Record<string, unknown>
          await s.reorderRow(String(input.rowId ?? ''), Number(input.priority ?? 1))
          await nextFrame()
          return { ok: true }
        },
      },
      {
        name: 'dev_model_preferences_delete_row',
        description: 'Delete a row from the Dev model preferences table by rowId.',
        inputSchema: {
          type: 'object',
          properties: { rowId: { type: 'string' } },
          required: ['rowId'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: true },
        execute: async (raw) => {
          const s = ensureEditable()
          const rowId = String((raw as Record<string, unknown>).rowId ?? '')
          if (!s.rows.some((r) => r.id === rowId)) throw new Error('Row not found.')
          flushSync(() => { void s.deleteRow(rowId) })
          await nextFrame()
          return { ok: true }
        },
      },
      {
        name: 'dev_model_preferences_reset_defaults',
        description: 'Reset the Dev model preferences table to Nessie defaults.',
        inputSchema: {
          type: 'object',
          properties: { removeCustomRows: { type: 'boolean' } },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: true },
        execute: async (raw) => {
          const s = ensureEditable()
          const removeCustom = Boolean((raw as Record<string, unknown>).removeCustomRows)
          await s.resetDefaults(removeCustom)
          await nextFrame()
          return { ok: true }
        },
      },
    ]
  }, [admitted, root])

  useSiteAgentCapabilities(root, definitions)
}
