import assert from 'node:assert/strict'
import test from 'node:test'
import {
  aggregateCatalogModels,
  compileDevModelPreferencesPrompt,
  createDefaultDevModelRows,
  type DevModelDiscoverySource,
  type DevModelPreferenceRow,
  type DevModelPreferencesResponse,
} from '@nessie/schemas/dev-model-preferences'

import {
  acceptLocalAutosave,
  buildPendingConflictOn409,
  createSerializedWriteQueue,
  extractConflictView,
  mergeAutosavePatches,
  mergeServerRowsWithDrafts,
  prepareQueuedAutosavePatch,
  rebaseDevModelRows,
} from '../src/components/features/dev/model-preferences/devModelPreferencesConflict'
import {
  selectCatalogForCompiler,
  type DevModelPreferencesPatch,
} from '../src/components/features/dev/model-preferences/devModelPreferencesRowOps'
import {
  formatResetDefaultsToolResult,
  validateAddRowToolInput,
  validateUpdateRowToolInput,
} from '../src/components/features/dev/model-preferences/useDevModelPreferencesPageTools'

test('a local acknowledgement preserves an immediate reversal, but a different revision still rebases', () => {
  const rows = createDefaultDevModelRows().slice(0, 3)
  const moved = [rows[1]!, rows[0]!, rows[2]!]
  const undo = { patch: { rows }, baseRevision: 4, baseRows: rows }
  acceptLocalAutosave(undo, 4, { revision: 5, rows: moved })
  assert.deepEqual(prepareQueuedAutosavePatch(undo, 5, moved)?.patch.rows, rows)

  // Another writer changed a note before the reversal could be sent.
  const newer = moved.map((row, index) => index === 0 ? { ...row, notes: 'Team edit' } : row)
  acceptLocalAutosave(undo, 3, { revision: 6, rows: newer })
  const rebased = prepareQueuedAutosavePatch(undo, 6, newer)?.patch.rows
  assert.deepEqual(rebased?.map(row => row.id), rows.map(row => row.id))
  assert.equal(rebased?.[1]?.notes, 'Team edit')
})

test('a queued reset and the table that undoes it cannot both reach the API', () => {
  const reset = { resetToDefaults: { removeCustomRows: true } }
  const table = { rows: createDefaultDevModelRows().slice(0, 2) }
  const notice = { dismissUpgradeNotice: true }
  assert.deepEqual(mergeAutosavePatches<DevModelPreferencesPatch>({ ...reset, ...notice }, table),
    { ...table, ...notice })
  assert.deepEqual(mergeAutosavePatches<DevModelPreferencesPatch>({ ...table, ...notice }, reset),
    { ...reset, ...notice })
})

test('extractConflictView reads current preferences from standard ApiClientError details envelope (409)', () => {
  const rows = createDefaultDevModelRows()
  const current: DevModelPreferencesResponse = {
    revision: 7,
    defaultsVersion: 1,
    corrupt: false,
    canEdit: true,
    connectedComputers: 1,
    onlineComputers: 1,
    discoveryIncomplete: false,
    availableModels: [],
    catalogModels: {},
    rows,
    deletedPresetKeys: [],
    upgradeNotice: null,
    compiled: compileDevModelPreferencesPrompt(rows, {}),
  }

  assert.deepEqual(extractConflictView({ status: 409, details: { current } }), current)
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

  const committedDraft: DevModelPreferenceRow = { ...localDraft, workTypeCustom: 'Docs' }
  const mergedCommitted = mergeServerRowsWithDrafts(
    [...serverRows, committedDraft],
    [...serverRows, committedDraft],
  )
  assert.equal(mergedCommitted.length, 3)
})

test('R3 / Item 2: note edit during in-flight WebMCP add rebases onto added row; immediate 409 drops queued autosave', async () => {
  const baseRows = createDefaultDevModelRows().slice(0, 2)
  const webmcpRow: DevModelPreferenceRow = {
    id: 'custom:webmcp-added',
    presetKey: null,
    presetVersion: null,
    editedFromDefault: false,
    modelSlug: 'inkling-2',
    workTypeKey: null,
    workTypeCustom: 'Articles',
    effort: null,
    maxEffort: null,
    notes: 'Added by WebMCP',
  }

  // Case 2a: WebMCP add is in flight at rev 0; user edits row 0 notes during flight.
  // When WebMCP lands at rev 1, queued note autosave rebases onto [baseRows, webmcpRow] and keeps BOTH!
  let syncedRev = 0
  let syncedServerRows = [...baseRows]
  const sent: Array<{ rev: number; rows: DevModelPreferenceRow[] }> = []
  let releaseWebMcp!: () => void
  const webMcpGate = new Promise<void>((resolve) => { releaseWebMcp = resolve })

  const queue = createSerializedWriteQueue<{ rows?: DevModelPreferenceRow[] }, { revision: number }>({
    prepareAutosave: (entry) => prepareQueuedAutosavePatch(entry, syncedRev, syncedServerRows)?.patch ?? null,
    send: async (patch) => {
      const rev = syncedRev
      const rows = patch.rows ?? []
      sent.push({ rev, rows })
      if (rev === 0) await webMcpGate
      syncedRev = rev + 1
      syncedServerRows = rows
      return { revision: syncedRev }
    },
  })

  const webmcpPromise = queue.enqueueImmediate(() => ({ rows: [...syncedServerRows, webmcpRow] }))
  // User edits row 0 notes while WebMCP is in flight (captured at baseRevision 0, without webmcpRow).
  const notedRows = baseRows.map((r, i) => (i === 0 ? { ...r, notes: 'User note during WebMCP' } : r))
  queue.enqueueAutosave({ baseRevision: 0, baseRows: [...baseRows], patch: { rows: notedRows } })

  assert.equal(sent.length, 1)
  releaseWebMcp()
  const webmcpResult = await webmcpPromise
  assert.equal(webmcpResult.revision, 1)

  await new Promise((r) => setTimeout(r, 20))
  assert.equal(sent.length, 2)
  assert.equal(sent[1]!.rev, 1)
  // Both user's note AND WebMCP's added row survive!
  assert.equal(sent[1]!.rows[0]!.notes, 'User note during WebMCP')
  assert.equal(sent[1]!.rows.some((r) => r.id === webmcpRow.id), true)

  // Case 2b: Immediate save gets 409 while an autosave is queued behind it -> queued autosave is DROPPED,
  // never overwriting the teammate's rev 1!
  let release409!: () => void
  const gate409 = new Promise<void>((resolve) => { release409 = resolve })
  const calls409: number[] = []
  let rev409 = 0
  const queue409 = createSerializedWriteQueue<{ rows?: DevModelPreferenceRow[] }, { revision: number }>({
    send: async () => {
      calls409.push(rev409)
      await gate409
      rev409 = 1
      throw Object.assign(new Error('conflict'), { status: 409 })
    },
  })
  const failingImmediate = queue409.enqueueImmediate(() => ({ rows: [...baseRows, webmcpRow] }))
  queue409.enqueueAutosave({ baseRevision: 0, baseRows: [...baseRows], patch: { rows: notedRows } })
  release409()
  await assert.rejects(failingImmediate, /conflict/)
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(calls409, [0], 'queued stale autosave must be dropped after immediate 409')
})

test('Item 1: second queued edit survives 409 conflict and new edit does not discard pending conflict set', () => {
  const baseRows = createDefaultDevModelRows().slice(0, 3)
  const r0 = baseRows[0]!
  const r1 = baseRows[1]!
  const r2 = baseRows[2]!

  // Autosave A edited r0; queued edit B edited r2 + added custom row C2.
  const customB: DevModelPreferenceRow = {
    id: 'custom:edit-b',
    presetKey: null,
    presetVersion: null,
    editedFromDefault: false,
    modelSlug: 'inkling-2',
    workTypeKey: null,
    workTypeCustom: 'Queued edit B',
    effort: null,
    maxEffort: null,
    notes: 'Edit B note',
  }
  const patchA = { rows: [{ ...r0, notes: 'Edit A note' }, r1, r2] }
  const currentLocalWithAB = [{ ...r0, notes: 'Edit A note' }, r1, { ...r2, notes: 'Edit B on r2' }, customB]

  // Teammate edited r1 at rev 1 -> A gets 409.
  const serverRev1 = [r0, { ...r1, effort: 'low' }, r2]
  const pending1 = buildPendingConflictOn409(null, baseRows, currentLocalWithAB, patchA)
  assert.equal(pending1.localRows.some((r) => r.id === customB.id), true)

  // Re-applying pending1 onto serverRev1 preserves teammate's r1 + Edit A + Edit B!
  const rebased1 = rebaseDevModelRows(pending1.baseRows, pending1.localRows, serverRev1)
  assert.equal(rebased1.rows[0]!.notes, 'Edit A note')
  assert.equal(rebased1.rows[1]!.effort, 'low')
  assert.equal(rebased1.rows[2]!.notes, 'Edit B on r2')
  assert.equal(rebased1.rows.some((r) => r.id === customB.id), true)

  // While conflict banner is showing, user makes edit C on r1 notes -> pending1 stays alive and combines cleanly!
  const serverRev2WithC = [r0, { ...r1, effort: 'low', notes: 'Edit C while banner shown' }, r2]
  const rebasedAfterC = rebaseDevModelRows(pending1.baseRows, pending1.localRows, serverRev2WithC)
  assert.equal(rebasedAfterC.rows[0]!.notes, 'Edit A note')
  assert.equal(rebasedAfterC.rows[1]!.effort, 'low')
  assert.equal(rebasedAfterC.rows[1]!.notes, 'Edit C while banner shown')
  assert.equal(rebasedAfterC.rows[2]!.notes, 'Edit B on r2')
  assert.equal(rebasedAfterC.rows.some((r) => r.id === customB.id), true)
})

test('R4: client draft preview uses persisted catalogModels and matches worker even for offline-only effort', () => {
  const onlineSource: DevModelDiscoverySource = {
    sourceId: 'exec-cli:a:codex',
    sourceKind: 'executor_cli',
    computerId: 'exec:a',
    checkedAt: '2026-12-16T12:00:00.000Z',
    models: {
      'sol-6.2': {
        slug: 'sol-6.2',
        displayName: 'Sol 6.2',
        vendor: 'openai',
        kind: 'live',
        efforts: ['low', 'medium'],
      },
    },
  }
  const offlineSource: DevModelDiscoverySource = {
    sourceId: 'exec-cli:b:codex',
    sourceKind: 'executor_cli',
    computerId: 'exec:b',
    checkedAt: '2026-12-16T11:00:00.000Z',
    models: {
      'sol-6.2': {
        slug: 'sol-6.2',
        displayName: 'Sol 6.2',
        vendor: 'openai',
        kind: 'live',
        efforts: ['low', 'medium', 'high', 'xhigh'],
      },
    },
  }
  const sources = { [onlineSource.sourceId]: onlineSource, [offlineSource.sourceId]: offlineSource }
  const { bySlug } = aggregateCatalogModels(sources)
  const { available } = aggregateCatalogModels(sources, new Set([onlineSource.sourceId]))
  assert.deepEqual(available[0]!.efforts, ['low', 'medium'])
  assert.deepEqual(bySlug['sol-6.2']!.efforts, ['low', 'medium', 'high', 'xhigh'])

  const draftRows = createDefaultDevModelRows().slice(0, 2)
  const clientCatalog = selectCatalogForCompiler({ availableModels: available, catalogModels: bySlug })
  const clientPreview = compileDevModelPreferencesPrompt(draftRows, clientCatalog)
  const workerPrompt = compileDevModelPreferencesPrompt(draftRows, bySlug)
  assert.equal(clientPreview.prompt, workerPrompt.prompt)
  assert.equal(clientPreview.rows[1]!.effortCell, 'medium, up to xhigh for harder work')
})

test('R12: rebaseDevModelRows keeps concurrent server edits while re-applying local edits, additions & deletes', () => {
  const baseRows = createDefaultDevModelRows().slice(0, 3)
  const r0 = baseRows[0]!
  const r1 = baseRows[1]!
  const r2 = baseRows[2]!

  const serverAdded: DevModelPreferenceRow = {
    id: 'custom:from-person-b',
    presetKey: null,
    presetVersion: null,
    editedFromDefault: false,
    modelSlug: 'neon-4',
    workTypeKey: null,
    workTypeCustom: 'Benchmarks',
    effort: 'high',
    maxEffort: null,
    notes: 'Added by Person B',
  }
  const serverRows: DevModelPreferenceRow[] = [
    { ...r0, effort: 'high' },
    { ...r1, effort: 'low' },
    r2,
    serverAdded,
  ]
  const localAdded: DevModelPreferenceRow = {
    id: 'custom:from-person-a',
    presetKey: null,
    presetVersion: null,
    editedFromDefault: false,
    modelSlug: 'inkling-2',
    workTypeKey: null,
    workTypeCustom: 'Writing articles',
    effort: null,
    maxEffort: null,
    notes: 'Added by Person A',
  }
  const localRows: DevModelPreferenceRow[] = [
    { ...r0, notes: 'Updated by Person A' },
    r1,
    localAdded,
  ]

  const rebased = rebaseDevModelRows(baseRows, localRows, serverRows)
  assert.equal(rebased.hasChanges, true)
  assert.equal(rebased.rows[0]!.effort, 'high')
  assert.equal(rebased.rows[0]!.notes, 'Updated by Person A')
  assert.equal(rebased.rows[1]!.effort, 'low')
  assert.equal(rebased.rows.some((r) => r.id === r2.id), false)
  assert.equal(rebased.rows.some((r) => r.id === serverAdded.id), true)
  assert.equal(rebased.rows.some((r) => r.id === localAdded.id), true)
})

test('R13 & R15: WebMCP input validators reject invisible text, inverted efforts, and unoffered efforts', () => {
  const row = createDefaultDevModelRows()[0]!
  assert.throws(
    () => validateAddRowToolInput({ modelSlug: 'inkling-2', workTypeCustom: '\u200B\u200C\uFEFF' }, {}),
    /workTypeCustom must contain 1-120 visible characters/,
  )
  assert.throws(
    () => validateAddRowToolInput({ modelSlug: '\u200B\u200D', workTypeCustom: 'Docs' }, {}),
    /modelSlug must contain 1-120 visible characters/,
  )
  assert.throws(
    () => validateUpdateRowToolInput({ workTypeCustom: '\u200B\uFEFF' }, row, {}),
    /workTypeCustom must contain 1-120 visible characters/,
  )
  const validPatch = validateUpdateRowToolInput({ workTypeCustom: 'Writing articles' }, row, {})
  assert.equal(validPatch.workTypeKey, null)
  assert.equal(validPatch.workTypeCustom, 'Writing articles')

  const known = {
    'claude-opus-5-5': {
      slug: 'claude-opus-5-5',
      displayName: 'Opus 5.5',
      vendor: 'anthropic' as const,
      kind: 'live' as const,
      efforts: ['low', 'medium', 'high'],
      lastSeenAt: '2026-12-16T12:00:00.000Z',
      onlineComputers: 1,
      online: true,
    },
  }
  assert.throws(
    () => validateAddRowToolInput(
      { modelSlug: 'claude-opus-5-5', workTypeKey: 'research', effort: 'high', maxEffort: 'low' },
      known,
    ),
    /strictly higher/,
  )
  assert.throws(
    () => validateUpdateRowToolInput({ effort: 'xhigh' }, row, known),
    /not offered/,
  )
  const validNullMax = validateUpdateRowToolInput({ effort: 'high', maxEffort: null }, row, known)
  assert.equal(validNullMax.effort, 'high')
  assert.equal(validNullMax.maxEffort, null)

  // Round 4 Item 2: WebMCP reset tool result reports droppedCustomRows cleanly.
  const rows = createDefaultDevModelRows()
  const dropped = [{
    id: 'custom:inv',
    reasonCode: 'missing_model' as const,
    reason: 'Model slug must contain visible characters.',
    modelSlug: '',
    workTypeKey: 'research' as const,
    workTypeCustom: '',
  }]
  const resetResult = formatResetDefaultsToolResult({
    revision: 6,
    defaultsVersion: 1,
    corrupt: false,
    canEdit: true,
    connectedComputers: 1,
    onlineComputers: 1,
    discoveryIncomplete: false,
    availableModels: [],
    catalogModels: {},
    rows,
    deletedPresetKeys: [],
    upgradeNotice: null,
    droppedCustomRows: dropped,
    compiled: compileDevModelPreferencesPrompt(rows, {}),
  })
  assert.deepEqual(resetResult.droppedCustomRows, dropped)
  assert.equal(resetResult.revision, 6)
  assert.equal(resetResult.rowCount, rows.length)
})
