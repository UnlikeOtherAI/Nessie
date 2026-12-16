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
  createSerializedWriteQueue,
  extractConflictView,
  mergeServerRowsWithDrafts,
  rebaseDevModelRows,
} from '../src/components/features/dev/model-preferences/devModelPreferencesConflict'
import { selectCatalogForCompiler } from '../src/components/features/dev/model-preferences/devModelPreferencesRowOps'
import {
  validateAddRowToolInput,
  validateUpdateRowToolInput,
} from '../src/components/features/dev/model-preferences/useDevModelPreferencesPageTools'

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

test('R3: createSerializedWriteQueue serializes WebMCP immediate writes behind in-flight autosave', async () => {
  let syncedRev = 0
  const seenCalls: Array<{ tag: string; rev: number }> = []
  let releaseFirst!: () => void
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })

  const queue = createSerializedWriteQueue<{ tag: string }, { revision: number }>({
    send: async (patch) => {
      const rev = syncedRev
      seenCalls.push({ tag: patch.tag, rev })
      if (patch.tag === 'autosave-1') await firstGate
      syncedRev = rev + 1
      return { revision: syncedRev }
    },
  })

  // Start slow autosave at rev 0.
  queue.enqueueAutosave({ tag: 'autosave-1' })
  // WebMCP immediate mutation arrives while autosave is in flight.
  const immediatePromise = queue.enqueueImmediate(() => ({ tag: `webmcp-at-rev-${syncedRev}` }))
  // Another autosave arrives behind WebMCP.
  queue.enqueueAutosave({ tag: 'autosave-2' })

  assert.equal(seenCalls.length, 1)
  releaseFirst()
  const immediateResult = await immediatePromise
  assert.equal(immediateResult.revision, 2)

  // Allow trailing autosave to settle.
  await new Promise((r) => setTimeout(r, 15))
  assert.deepEqual(seenCalls, [
    { tag: 'autosave-1', rev: 0 },
    { tag: 'webmcp-at-rev-1', rev: 1 },
    { tag: 'autosave-2', rev: 2 },
  ])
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
  // Online-prioritized availableModels only shows ['low', 'medium'], while persisted bySlug includes 'xhigh'.
  assert.deepEqual(available[0]!.efforts, ['low', 'medium'])
  assert.deepEqual(bySlug['sol-6.2']!.efforts, ['low', 'medium', 'high', 'xhigh'])

  const draftRows = createDefaultDevModelRows().slice(0, 2)
  const clientCatalog = selectCatalogForCompiler({ availableModels: available, catalogModels: bySlug })
  const clientPreview = compileDevModelPreferencesPrompt(draftRows, clientCatalog)
  const workerPrompt = compileDevModelPreferencesPrompt(draftRows, bySlug)
  assert.equal(clientPreview.prompt, workerPrompt.prompt)
  assert.equal(clientPreview.rows[1]!.effortCell, 'xhigh')
})

test('R12: rebaseDevModelRows keeps concurrent server edits while re-applying local edits, additions & deletes', () => {
  const baseRows = createDefaultDevModelRows().slice(0, 3)
  const r0 = baseRows[0]!
  const r1 = baseRows[1]!
  const r2 = baseRows[2]!

  // Person B edited r1's effort AND r0's effort, and added server custom row S1.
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

  // Person A edited r0's notes, deleted r2, and added custom row C1.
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
  // r0 keeps BOTH Person B's effort AND Person A's notes!
  assert.equal(rebased.rows[0]!.effort, 'high')
  assert.equal(rebased.rows[0]!.notes, 'Updated by Person A')
  // r1 keeps Person B's effort!
  assert.equal(rebased.rows[1]!.effort, 'low')
  // r2 deleted by Person A is absent; BOTH S1 and C1 are present!
  assert.equal(rebased.rows.some((r) => r.id === r2.id), false)
  assert.equal(rebased.rows.some((r) => r.id === serverAdded.id), true)
  assert.equal(rebased.rows.some((r) => r.id === localAdded.id), true)
})

test('R13: WebMCP input validators reject default-ignorable-only custom workType and modelSlug', () => {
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
  // Valid custom work type still succeeds cleanly.
  const validPatch = validateUpdateRowToolInput({ workTypeCustom: 'Writing articles' }, row, {})
  assert.equal(validPatch.workTypeKey, null)
  assert.equal(validPatch.workTypeCustom, 'Writing articles')

  // R15: WebMCP rejects inverted effort range and unoffered effort on known models; null maxEffort stays valid.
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
})
