import assert from 'node:assert/strict'
import test from 'node:test'
import { retireTeamContent } from '../src/lib/team-content-context'
import { mountNativeDocuments } from './finance-native-documents-ui-fixture'

test('document view and combined financial views are independently admitted', async () => {
  const ui = await mountNativeDocuments('balanceDenied')
  try {
    await ui.waitFor(() => Boolean(ui.query.data) && ui.amounts.isError)
    assert.equal(ui.query.data?.document.value.content.billTo.commercial.legalName?.value, 'Historical customer Ltd')
    assert.equal(ui.amounts.data, undefined)
    assert.ok(ui.state.calls.every(call => ['document', 'balance', 'receipt'].includes(call.method)))
  } finally { await ui.close() }
})
test('all financial follow-up reads pin the admitted document point', async () => {
  const ui = await mountNativeDocuments()
  try {
    await ui.waitFor(() => Boolean(ui.amounts.data))
    const call = ui.state.calls.find(item => item.method === 'balance')!
    assert.deepEqual((call.input as { snapshot: unknown }).snapshot, {
      ledgerId: ui.point.ledgerId, throughSequence: ui.point.throughSequence,
      knownThrough: ui.point.knownThrough, effectiveThrough: ui.point.effectiveThrough })
    assert.equal(ui.amounts.data?.kind, 'invoice')
    if (ui.amounts.data?.kind === 'invoice') assert.equal(ui.amounts.data.data.balance.outstanding.amount, '70.00')
  } finally { await ui.close() }
})
test('receipt failure preserves original accepted receipt and never repeats an effect', async () => {
  const ui = await mountNativeDocuments()
  const accepted = structuredClone(ui.receipt)
  try {
    await ui.waitFor(() => Boolean(ui.recovery.data?.receipt))
    ui.state.mode = 'receiptDenied'; await ui.cycle()
    await ui.waitFor(() => ui.recovery.isError)
    assert.equal(ui.recovery.data, undefined)
    assert.deepEqual(ui.receipt, accepted)
    assert.ok(ui.state.calls.every(call => !['issue', 'create', 'retry', 'write'].includes(call.method)))
  } finally { await ui.close() }
})
test('a missing receipt remains unknown and retains the original operation identity', async () => {
  const ui = await mountNativeDocuments('receiptNull')
  try {
    await ui.waitFor(() => Boolean(ui.recovery.data))
    assert.equal(ui.recovery.data?.receipt, null)
    assert.equal(ui.recovery.data?.absence, 'no_committed_receipt_in_snapshot')
    const calls = ui.state.calls.filter(call => call.method === 'receipt')
    assert.ok(calls.every(call => (call.input as { operationId: string }).operationId === ui.document.operationId))
  } finally { await ui.close() }
})
test('a document from a different team is refused before it reaches the page', async () => {
  const ui = await mountNativeDocuments('wrongTeam')
  try { await ui.waitFor(() => ui.query.isError); assert.equal(ui.query.data, undefined) }
  finally { await ui.close() }
})
test('hidden and retired-team pages discard a held read without clearing the original receipt', async () => {
  const ui = await mountNativeDocuments()
  try {
    await ui.waitFor(() => Boolean(ui.query.data))
    const accepted = structuredClone(ui.receipt)
    ui.hold(); await ui.cycle(); await ui.visibility('hidden'); retireTeamContent(); ui.release(); await ui.flush()
    assert.equal(ui.query.data, undefined); assert.equal(ui.query.canUse(), false)
    assert.deepEqual(ui.receipt, accepted)
  } finally { await ui.close() }
})
test('pilot retirement removes financial values and fences a pending response', async () => {
  const ui = await mountNativeDocuments()
  try {
    await ui.waitFor(() => Boolean(ui.query.data))
    ui.hold(); await ui.cycle()
    await ui.render({ ...ui.me, user: { ...ui.me.user, superAdmin: false } })
    ui.release(); await ui.flush()
    assert.equal(ui.query.data, undefined); assert.equal(ui.amounts.data, undefined)
  } finally { await ui.close() }
})
