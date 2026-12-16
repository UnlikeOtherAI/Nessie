import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
} from '@nessie/schemas/dev-model-preferences'

import {
  extractConflictView,
  mergeServerRowsWithDrafts,
} from '../src/components/features/dev/model-preferences/useDevModelPreferencesState'

test('extractConflictView reads current preferences from standard ApiClientError details envelope (409)', () => {
  const rows = createDefaultDevModelRows()
  const current: DevModelPreferencesResponse = {
    revision: 7,
    defaultsVersion: 1,
    canEdit: true,
    connectedComputers: 1,
    onlineComputers: 1,
    discoveryIncomplete: false,
    availableModels: [],
    rows,
    deletedPresetKeys: [],
    upgradeNotice: null,
    compiled: compileDevModelPreferencesPrompt(rows, {}),
  }

  // Standard ApiClientError shape (`details: { current }`).
  assert.deepEqual(extractConflictView({ status: 409, details: { current } }), current)
  // Non-409 ignored.
  assert.equal(extractConflictView({ status: 500, details: { current } }), null)
  assert.equal(extractConflictView(null), null)
})

test('mergeServerRowsWithDrafts keeps local incomplete draft rows while syncing committed server rows', () => {
  const serverRows = createDefaultDevModelRows().slice(0, 2)
  const localDraft: DevModelPreferenceRow = {
    id: 'custom:draft-1',
    presetKey: null,
    presetVersion: null,
    editedFromDefault: false,
    modelSlug: 'sol-6.2',
    workTypeKey: null,
    workTypeCustom: '',
    effort: 'medium',
    maxEffort: null,
    notes: '',
  }
  const merged = mergeServerRowsWithDrafts(serverRows, [...serverRows, localDraft])
  assert.equal(merged.length, 3)
  assert.equal(merged[2]?.id, 'custom:draft-1')

  // Once the draft is completed and committed by the server, no duplicate is added.
  const committedDraft: DevModelPreferenceRow = { ...localDraft, workTypeCustom: 'Docs' }
  const mergedCommitted = mergeServerRowsWithDrafts(
    [...serverRows, committedDraft],
    [...serverRows, committedDraft],
  )
  assert.equal(mergedCommitted.length, 3)
})
