import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { mountDraftEditor, key } from './finance-drafts-ui-fixture'
import { buildDraftContent, replaceParty } from '../src/facades/finance-drafts/model'
import { retireTeamContent } from '../src/lib/team-content-context'
const editTerms = async (ui: Awaited<ReturnType<typeof mountDraftEditor>>, words = 'moje slova, prosím') =>
  act(async () => ui.editor.draft.setDraft(current => ({ ...current, edits: { ...current.edits, terms: words } })))

test('refused local storage preserves entered words and prevents mutation dispatch', async () => {
  const ui = await mountDraftEditor()
  const store = Object.getPrototypeOf(ui.dom.window.localStorage) as Storage
  const original = store.setItem
  try {
    store.setItem = () => { throw new Error('quota') }
    await editTerms(ui)
    await act(async () => { await ui.editor.synchronize() })
    assert.equal(ui.writes.length, 0); assert.equal(ui.editor.storageFailure, 'buffer')
    assert.equal(buildDraftContent(ui.editor.draft.draft)?.terms?.value, 'moje slova, prosím')
    assert.ok(ui.editor.draft.draft.attempt)
  } finally { store.setItem = original; await ui.close() }
})
test('lost response reconciles the same key through its receipt and reloads current detail', async () => {
  const ui = await mountDraftEditor()
  try {
    ui.loseResponse(); await editTerms(ui)
    await act(async () => { await ui.editor.synchronize() })
    const pending = ui.editor.draft.draft.attempt!
    assert.equal(ui.writes.length, 1)
    await act(async () => { await ui.editor.check() })
    assert.equal(ui.writes.length, 1); assert.equal(ui.editor.draft.draft.attempt, null)
    assert.ok(ui.reads.includes('/api/v1/finance/drafts/receipts/' + pending.body.key))
    assert.equal(ui.editor.draft.draft.revision, ui.row.revision)
  } finally { await ui.close() }
})
test('View-only recovery still reads an original receipt after write revocation', async () => {
  const ui = await mountDraftEditor()
  try {
    ui.loseResponse(); await editTerms(ui)
    await act(async () => { await ui.editor.synchronize() })
    ui.setActions({ create: false, edit: false, revoke: false }); await ui.cycle()
    await ui.waitFor(() => ui.editor.active && !ui.editor.canEdit)
    await act(async () => { await ui.editor.check() })
    assert.equal(ui.editor.draft.draft.attempt, null); assert.equal(ui.writes.length, 1)
  } finally { await ui.close() }
})
test('new edits never change an unresolved immutable body', async () => {
  const ui = await mountDraftEditor()
  const store = Object.getPrototypeOf(ui.dom.window.localStorage) as Storage; const original = store.setItem
  try {
    store.setItem = () => { throw new Error('quota') }; await editTerms(ui, 'original')
    await act(async () => { await ui.editor.synchronize() })
    const exact = structuredClone(ui.editor.draft.draft.attempt)
    await editTerms(ui, 'nouveau texte séparé')
    assert.deepEqual(ui.editor.draft.draft.attempt, exact)
    assert.equal(buildDraftContent(ui.editor.draft.draft)?.terms?.value, 'nouveau texte séparé')
    assert.equal(ui.writes.length, 0)
  } finally { store.setItem = original; await ui.close() }
})
test('an old successful receipt cannot adopt a competing current revision', async () => {
  const ui = await mountDraftEditor()
  try {
    ui.loseResponse(); await editTerms(ui)
    await act(async () => { await ui.editor.synchronize() }); ui.compete()
    await act(async () => { await ui.editor.check() })
    assert.equal(ui.editor.state, 'conflict'); assert.ok(ui.editor.draft.draft.attempt)
    assert.equal(ui.editor.latest?.content.terms?.value, 'Other tab accepted')
    assert.equal(ui.writes.length, 1)
  } finally { await ui.close() }
})
test('concurrent CAS refuses without changing the original expected revision or overwriting the other tab', async () => {
  const ui = await mountDraftEditor()
  try {
    await editTerms(ui); ui.compete()
    await act(async () => { await ui.editor.synchronize() })
    await ui.waitFor(() => Boolean(ui.editor.latest))
    assert.equal(ui.editor.state, 'conflict')
    assert.equal(ui.editor.draft.draft.attempt?.body.expectedRevision, 1)
    assert.equal(ui.row.content.terms?.value, 'Other tab accepted')
  } finally { await ui.close() }
})
test('deleted document cannot be recreated by autosave or a new operation identity', async () => {
  const ui = await mountDraftEditor()
  try {
    await editTerms(ui); ui.tombstone()
    await act(async () => { await ui.editor.synchronize() })
    assert.equal(ui.editor.state, 'gone'); assert.equal(ui.editor.draft.draft.attempt?.body.expectedRevision, 1)
    const operationKey = ui.editor.draft.draft.attempt?.body.key
    await act(async () => { await ui.editor.synchronize() })
    assert.equal(ui.editor.draft.draft.attempt?.body.key, operationKey)
    assert.ok(ui.row.deletedAt)
  } finally { await ui.close() }
})
test('hidden and selected-team retirement remove current admission and fence held reads', async () => {
  const ui = await mountDraftEditor()
  try {
    ui.hold(); await ui.cycle(); await ui.visibility('hidden')
    assert.equal(ui.editor.active, false); assert.equal(ui.editor.record.data, undefined)
    retireTeamContent(); ui.release(); await ui.flush()
    assert.equal(ui.editor.active, false); assert.equal(ui.writes.length, 0)
  } finally { await ui.close() }
})
test('receipt-null retry under revoked action never dispatches a replacement', async () => {
  const ui = await mountDraftEditor()
  try {
    await act(async () => ui.editor.draft.setDraft(current => ({ ...current,
      attempt: { method: 'put', body: { contractVersion: 1, key, draftId: current.draftId,
        expectedRevision: 1, content: buildDraftContent(current)! } } })))
    ui.setActions({ edit: false }); await ui.cycle(); await ui.waitFor(() => ui.editor.active && !ui.editor.canEdit)
    await act(async () => { await ui.editor.retry() })
    assert.equal(ui.writes.length, 0); assert.equal(ui.editor.state, 'writeDenied')
    assert.equal(ui.editor.draft.draft.attempt?.body.key, key)
  } finally { await ui.close() }
})

test('changed-body key refusal keeps the original ID, key and body for inspection', async () => {
  const ui = await mountDraftEditor()
  try {
    ui.keyConflict(); await editTerms(ui)
    await act(async () => { await ui.editor.synchronize() })
    const attempt = structuredClone(ui.editor.draft.draft.attempt)
    assert.equal(ui.editor.state, 'keyConflict')
    await editTerms(ui, 'different new words')
    assert.deepEqual(ui.editor.draft.draft.attempt, attempt)
    assert.equal(ui.writes.length, 1)
  } finally { await ui.close() }
})
test('team retirement fences an already admitted late success and preserves scoped pending evidence', async () => {
  const ui = await mountDraftEditor()
  try {
    ui.hold(); await ui.cycle()
    await ui.render({ ...ui.me, context: { ...ui.me.context, teamId: null } })
    ui.release(); await ui.flush()
    assert.equal(ui.editor.active, false); assert.equal(ui.editor.record.data, undefined)
    assert.equal(ui.writes.length, 0)
  } finally { await ui.close() }
})

test('a new party selection made during a pending attempt survives its old receipt', async () => {
  const ui = await mountDraftEditor()
  try {
    ui.loseResponse(); await editTerms(ui, 'Original A attempt')
    await act(async () => { await ui.editor.synchronize() })
    const original = structuredClone(ui.editor.draft.draft.attempt)
    await act(async () => ui.editor.draft.setDraft(current => replaceParty(current, 'billTo', {
      role: 'person', reference: { ...current.base!.billTo.reference, nativeObjectId: 'person', nativeRecordId: 'B' },
      commercial: {},
    })))
    assert.deepEqual(ui.editor.draft.draft.attempt, original)
    await act(async () => { await ui.editor.check() })
    assert.equal(ui.editor.draft.draft.attempt, null)
    assert.equal(buildDraftContent(ui.editor.draft.draft)?.billTo.reference.nativeRecordId, 'B')
    assert.deepEqual(buildDraftContent(ui.editor.draft.draft)?.billTo.commercial, {})
    assert.equal(ui.row.content.billTo.reference.nativeRecordId, 'client-a')
  } finally { await ui.close() }
})

test('storage retry verifies and reuses the original body while newer words remain separate', async () => {
  const ui = await mountDraftEditor()
  const store = Object.getPrototypeOf(ui.dom.window.localStorage) as Storage; const original = store.setItem
  try {
    store.setItem = () => { throw new Error('quota') }; await editTerms(ui, 'Original attempt')
    await act(async () => { await ui.editor.synchronize() })
    const exact = structuredClone(ui.editor.draft.draft.attempt)
    await editTerms(ui, 'Newer local text')
    store.setItem = original
    await act(async () => { await ui.editor.retryStorage() })
    assert.equal(ui.editor.storageFailure, null); assert.equal(ui.writes.length, 1)
    assert.deepEqual(ui.writes[0], exact!.body)
    assert.equal(ui.row.content.terms?.value, 'Original attempt')
    assert.equal(buildDraftContent(ui.editor.draft.draft)?.terms?.value, 'Newer local text')
  } finally { store.setItem = original; await ui.close() }
})
test('a failed recovery-copy write keeps conflict frozen until verified continuation succeeds', async () => {
  const ui = await mountDraftEditor()
  const store = Object.getPrototypeOf(ui.dom.window.localStorage) as Storage; const original = store.setItem
  try {
    await editTerms(ui, 'Local conflict text'); ui.compete()
    await act(async () => { await ui.editor.synchronize() })
    await ui.waitFor(() => Boolean(ui.editor.latest))
    const before = ui.writes.length
    store.setItem = () => { throw new Error('quota') }
    await act(async () => { await ui.editor.continueCurrent() })
    assert.equal(ui.editor.state, 'conflict'); assert.equal(ui.editor.storageFailure, 'continue')
    await act(async () => { await new Promise(done => setTimeout(done, 1800)) })
    assert.equal(ui.writes.length, before); assert.equal(ui.editor.state, 'conflict')
    assert.equal(buildDraftContent(ui.editor.draft.draft)?.terms?.value, 'Local conflict text')
    store.setItem = original
    await act(async () => { await ui.editor.retryStorage() })
    assert.equal(ui.editor.state, 'saved'); assert.equal(ui.editor.storageFailure, null)
    assert.equal(buildDraftContent(ui.editor.draft.draft)?.terms?.value, 'Other tab accepted')
    assert.equal(buildDraftContent(ui.editor.previousWords[0]!)?.terms?.value, 'Local conflict text')
    assert.equal(ui.editor.previousWords.length, 1); assert.equal(ui.writes.length, before)
  } finally { store.setItem = original; await ui.close() }
})
