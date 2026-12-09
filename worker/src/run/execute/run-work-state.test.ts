import assert from 'node:assert/strict'
import test from 'node:test'
import { renderPlan, renderWorkStateBlock, pageWorkLog } from './run-work-log-render.js'
import {
  appendReceipts, applyPlanEdit, closeWorkEpoch, continuedWorkState, emptyWorkState, MAX_PLAN_ITEMS,
  savedRead, workEvidenceInUse, type RunWorkState, type WorkReceipt,
} from './run-work-state.js'

const RUN = '00000000-0000-4000-8000-000000000001'
const evidence = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const receipt = (state: RunWorkState, kind: WorkReceipt['kind'], targetKey: string, extra: Partial<WorkReceipt> = {}):
  WorkReceipt => ({ kind, targetKey, tool: kind === 'created' ? 'clients_message_prepare' : 'web_fetch', runId: RUN,
  epoch: state.epoch, firstEpoch: state.epoch, at: '2026-12-08T14:02:00.000Z', ...extra })

test('a repeat read is one entry that remembers when its target was first reached', () => {
  let state = appendReceipts(emptyWorkState(), [receipt(emptyWorkState(), 'read', 'url:https://u-kocoura.cz',
    { evidenceId: evidence(1) })])
  state = closeWorkEpoch(state)
  state = appendReceipts(state, [receipt(state, 'read', 'url:https://u-kocoura.cz', { evidenceId: evidence(2) })])
  assert.equal(state.receipts.length, 1)
  assert.equal(state.receipts[0]!.firstEpoch, 0)
  assert.equal(savedRead(state, 'url:https://u-kocoura.cz')?.evidenceId, evidence(2))
  // Appending the same receipt again changes nothing.
  assert.deepEqual(appendReceipts(state, [state.receipts[0]!]), state)
})

test('an epoch progressed when it wrote, finished a step or reached a new target; a miss is not progress', () => {
  let state = emptyWorkState()
  state = appendReceipts(state, [receipt(state, 'read', 'url:https://kavarna.cz')])
  state = closeWorkEpoch(state)
  assert.equal(state.emptyEpochs, 0, 'a new page is progress')
  state = appendReceipts(state, [receipt(state, 'read', 'url:https://kavarna.cz', { epoch: state.epoch }),
    receipt(state, 'not_found', 'catalog:"todo"')])
  state = closeWorkEpoch(state)
  assert.equal(state.emptyEpochs, 1, 'reading the same page again and a catalog miss are not progress')
  state = closeWorkEpoch(state)
  assert.equal(state.emptyEpochs, 2)
  state = appendReceipts(state, [receipt(state, 'created', 'outbox:item-1', { label: 'info@kavarna.cz' })])
  state = closeWorkEpoch(state)
  assert.equal(state.emptyEpochs, 0, 'a saved Outbox item resets the count')
  state = applyPlanEdit(state, { items: [{ text: 'Kavárna Slavia', status: 'done' }] }).state
  assert.equal(state.epochTicks, 1)
  assert.equal(closeWorkEpoch(closeWorkEpoch(state)).emptyEpochs, 1, 'a ticked step is progress once')
})

test('the plan adds and changes steps, shortens long text and never refuses for size', () => {
  let { state, notes } = applyPlanEdit(emptyWorkState(), { items: [
    { text: 'Hospoda U Kocoura' }, { text: 'x'.repeat(400) }, { id: 'p9', status: 'done' }, { status: 'open' },
  ], rules: 'One email per call.' })
  assert.deepEqual(state.plan.items.map(item => item.id), ['p1', 'p2'])
  assert.equal(state.plan.items[1]!.text.length, 200)
  assert.deepEqual(notes, ['There is no step p9; nothing changed for it.', 'A new step needs its text.'])
  ;({ state } = applyPlanEdit(state, { items: [{ id: 'p1', status: 'done', evidenceIds: [evidence(3)] }] }))
  assert.equal(state.plan.items[0]!.status, 'done')
  assert.match(renderPlan(state), /- \[x\] p1 Hospoda U Kocoura \(evidence /)
  assert.match(renderPlan(state), /Working rules:\nOne email per call\./)
  const full = applyPlanEdit(emptyWorkState(), { items: Array.from({ length: MAX_PLAN_ITEMS + 5 },
    (_, index) => ({ text: `step ${index}` })) })
  assert.equal(full.state.plan.items.length, MAX_PLAN_ITEMS)
  assert.equal(full.notes.length, 5)
})

test('retirement keeps what open steps and the current epoch use, and nothing else', () => {
  let state = emptyWorkState()
  state = appendReceipts(state, [receipt(state, 'read', 'url:https://old.cz', { evidenceId: evidence(1) }),
    receipt(state, 'read', 'url:https://older.cz', { evidenceId: evidence(6) })])
  state = closeWorkEpoch(state)
  state = appendReceipts(state, [receipt(state, 'read', 'url:https://save-turn.cz', { evidenceId: evidence(3) })])
  state = closeWorkEpoch(state)
  state = appendReceipts(state, [receipt(state, 'read', 'url:https://new.cz', { evidenceId: evidence(2) }),
    receipt(state, 'read', 'url:https://parent.cz', { evidenceId: evidence(5), runId: 'parent' })])
  state = applyPlanEdit(state, { items: [{ text: 'Old venue', evidenceIds: [evidence(1)] },
    { text: 'Done venue', status: 'done', evidenceIds: [evidence(4)] }] }).state
  // Two epochs back is retirable unless an open step names it; the epoch just closed still counts.
  assert.deepEqual(workEvidenceInUse(state, RUN).sort(), [evidence(1), evidence(2), evidence(3)])
})

test('a continuation carries the log on; a stalled run continued by a person starts its count again', () => {
  const stalled = { ...closeWorkEpoch(closeWorkEpoch(emptyWorkState())), stalled: true }
  assert.equal(stalled.emptyEpochs, 2)
  assert.deepEqual(continuedWorkState(stalled), { ...stalled, emptyEpochs: 0, stalled: false })
  const moving = closeWorkEpoch(emptyWorkState())
  assert.deepEqual(continuedWorkState(moving), moving)
  assert.equal(continuedWorkState(undefined), undefined)
})

test('the rebuilt block lists writes, misses and reads with their handles, and stays bounded', () => {
  let state = emptyWorkState()
  state = appendReceipts(state, [receipt(state, 'created', 'outbox:item-1', { label: 'info@u-kocoura.cz',
    evidenceId: evidence(9) }), receipt(state, 'not_found', 'catalog:"todo checklist"', { tool: 'tool_catalog' }),
  ...Array.from({ length: 900 }, (_, index) => receipt(state, 'read', `url:https://venue-${index}.cz/kontakt`,
    { evidenceId: evidence(100 + index) }))])
  const block = renderWorkStateBlock(state, { runId: RUN, targetTokens: 40_000 })
  assert.match(block, /Saved so far: 1 created, 0 changed; 900 read, 1 not available\./)
  assert.match(block, /- created outbox:item-1 "info@u-kocoura.cz" \(clients_message_prepare, evidence /)
  assert.match(block, /- not available catalog:"todo checklist" \(tool_catalog,/)
  assert.match(block, /- and \d+ more; page them with context_view action "work_log"/)
  // 12% of a 40,000-token target for the log, 8% for the plan, as characters.
  assert.ok(block.length <= 40_000 * 0.2 * 4 + 50, `block is ${block.length} characters`)
  const page = pageWorkLog(state, RUN, 0)
  assert.equal(page.entries.length, 16)
  assert.equal(page.entries[0]!.target, 'url:https://venue-899.cz/kontakt', 'newest first')
  assert.equal(page.nextCursor, '16')
})
