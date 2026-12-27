import test from 'node:test'
import assert from 'node:assert/strict'
import { act } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { retireTeamContent } from '../src/lib/team-content-context'
import { readNativeActionJournal } from '../src/facades/finance-native-actions/journal'
import { mountNativeAction } from './finance-native-actions-ui-fixture'

test('actual source-only preparation cannot enable an injected effect port', async () => {
  const f = await mountNativeAction()
  try {
    await act(async () => f.action.prepare())
    assert.equal(f.action.review?.issueReadiness, 'unavailable'); assert.equal(f.action.canSubmit, false)
    const review = f.action.review
    assert.ok(review?.kind === 'invoice')
    assert.equal(review.preparation.countryEvaluation, 'requires_native_operation')
    await act(async () => f.action.submit()); assert.equal(f.writes.length, 0)
    assert.equal(f.action.draft.readDraft().attempt, null)
  } finally { await f.close() }
})
test('an original uncertain outcome recovers after source view is lost without invoking a writer', async () => {
  const f = await mountNativeAction()
  try {
    await act(async () => { await f.action.prepare() })
    await act(async () => f.retainPending())
    const original = structuredClone(f.action.draft.readDraft().attempt)
    f.denySource(); await act(async () => f.action.source.refetch())
    await f.waitFor(() => f.action.source.isError)
    await act(async () => f.action.check())
    assert.equal(f.action.draft.readDraft().attempt?.receipt?.key, original?.reviewed.command.key)
    assert.equal(f.writes.length, 0)
  } finally { await f.close() }
})
test('a refused preparation keeps the reason until the person changes a fact', async () => {
  const details = { reason: 'later_rules', effectiveFrom: '2026-01-01', effectiveThrough: '2026-12-31' }
  const f = await mountNativeAction(true, async () => {
    throw new ApiClientError('FINANCE_NATIVE_RULES_REFUSED', 'FINANCE_NATIVE_RULES_REFUSED', 409, details)
  })
  try {
    await act(async () => f.action.prepare())
    await act(async () => f.action.submit())
    assert.equal(f.action.state, 'refused')
    assert.deepEqual(f.action.refusal, details)
    assert.equal(f.action.draft.readDraft().attempt, null)
    await f.waitFor(() => f.action.source.canUse())
    await act(async () => f.action.update(current => ({ ...current })))
    assert.equal(f.action.refusal, null)
  } finally { await f.close() }
})
test('late recovery preserves newer local entries', async () => {
  const f = await mountNativeAction()
  try {
    await act(async () => f.action.prepare()); await act(async () => f.retainPending()); f.hold()
    let pending!: Promise<void>
    await act(async () => { pending = f.action.check(); await new Promise(done => setTimeout(done, 0)) })
    await act(async () => f.action.update(current => ({ ...current,
      fields: { ...current.fields, supplyDate: 'unfinished newer date' } })))
    await act(async () => { f.release(); await pending })
    assert.equal(f.action.draft.readDraft().fields.supplyDate, 'unfinished newer date')
    assert.ok(f.action.draft.readDraft().attempt?.receipt)
  } finally { await f.close() }
})
test('blocked durable storage retains the pending attempt and cannot invoke a writer', async () => {
  const f = await mountNativeAction()
  try {
    await act(async () => f.action.prepare()); await act(async () => f.retainPending(false))
    const original = f.dom.window.Storage.prototype.setItem
    f.dom.window.Storage.prototype.setItem = () => { throw new Error('quota') }
    try { await act(async () => f.action.check()) } finally { f.dom.window.Storage.prototype.setItem = original }
    assert.equal(f.writes.length, 0); assert.equal(f.action.state, 'storage')
    assert.ok(f.action.draft.readDraft().attempt)
  } finally { await f.close() }
})
test('retired selected-team recovery responses cannot publish a receipt', async () => {
  const f = await mountNativeAction()
  try {
    await act(async () => f.action.prepare()); await act(async () => f.retainPending()); f.hold()
    let pending!: Promise<void>
    await act(async () => { pending = f.action.check(); await new Promise(done => setTimeout(done, 0)) })
    await act(async () => { retireTeamContent(); f.release(); await pending })
    assert.equal(f.action.draft.readDraft().attempt, null)
    assert.equal(readNativeActionJournal(f.journalKey).active?.receipt, null)
    assert.equal(f.writes.length, 0)
  } finally { await f.close() }
})
test('a review answered after its window is discarded and stops reading as in progress', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const f = await mountNativeAction()
  try {
    f.hold()
    let pending!: Promise<void>
    await act(async () => { pending = f.action.prepare(); await new Promise(done => setTimeout(done, 0)) })
    await f.waitFor(() => f.action.state === 'reviewing')
    now += 31_000
    await act(async () => { f.release(); await pending })
    assert.equal(f.action.state, 'failed')
    assert.equal(f.action.busy, false)
    assert.equal(f.action.review, null)
    assert.equal(f.writes.length, 0)
  } finally { await f.close() }
})
