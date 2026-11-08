import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { mountNativeSummary } from './finance-native-summary-ui-fixture'
import { summaryClient } from './finance-native-summary-fixture'
import { formatNativeSummaryAmount } from '../src/components/features/finance/native-summary/FinanceNativeSummaryView'

test('native home exposes permitted readers, exact recorded amounts and a truthful missing dispute history', async () => {
  const ui = await mountNativeSummary()
  try {
    await ui.render(); await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('[data-native-summary-result]')))
    assert.match(ui.text(), /90.00/); assert.match(ui.text(), /20.00/); assert.match(ui.text(), /10.00/)
    assert.match(ui.text(), /Recorded dispute coverage is missing or incomplete/)
    assert.match(ui.text(), /contractual schedule is unavailable/)
    assert.equal(ui.text().includes('Zero outstanding'), false)
    assert.equal(ui.calls.some(path => /xero|books|crm/.test(path)), false)
    assert.equal(ui.text().includes('sourceIdentity'), false)
    assert.ok(ui.dom.window.document.querySelector('[data-finance-native-summary][data-nessie-private]'))
  } finally { await ui.close() }
})

test('client doorway carries the exact reviewed association while current CRM labels are independent', async () => {
  const ui = await mountNativeSummary(true)
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('90.00'))
    const button = [...ui.dom.window.document.querySelectorAll('button')].find(item => item.textContent === 'Invoices')!
    await act(async () => button.click())
    const url = new URL(ui.dom.window.document.querySelector('[data-location]')!.textContent!, 'http://localhost')
    assert.equal(url.pathname, '/finance/live/invoices')
    assert.deepEqual(JSON.parse(url.searchParams.get('client')!), summaryClient)
    assert.match(ui.text(), /original debtor stays unchanged/)
    assert.equal(ui.calls.some(path => path.includes('projectId')), false)
  } finally { await ui.close() }
})

test('empty and unreadable are distinct; a failed balance never paints a partial total', async () => {
  for (const mode of ['empty', 'failBalance', 'denied', 'noLedger'] as const) {
    const ui = await mountNativeSummary()
    try {
      if (mode === 'noLedger') ui.state.ledger = false
      else ui.state[mode] = true
      await ui.render()
      await ui.waitFor(() => ui.text().includes(mode === 'empty' ? 'No invoices are recorded in Nessie'
        : mode === 'noLedger' ? 'have not been set up' : 'not available with your current access'))
      assert.equal(ui.text().includes('90.00'), false)
      assert.equal(ui.text().includes('0.00'), false)
      if (mode === 'noLedger') assert.equal(ui.calls.some(path => path.includes('/invoices/query')), false)
    } finally { await ui.close() }
  }
})

test('only a fully admitted schedule presents dated amounts', async () => {
  const ui = await mountNativeSummary()
  try {
    ui.state.complete = true; await ui.render(); await ui.waitFor(() => ui.text().includes('Overdue'))
    assert.equal(ui.text().includes('schedule is unavailable'), false)
    assert.match(ui.text(), /do not predict cash receipts/)
  } finally { await ui.close() }
})

test('held responses cannot repaint balances after hidden-tab or principal retirement', async () => {
  for (const change of ['hidden', 'principal'] as const) {
    const ui = await mountNativeSummary()
    try {
      await ui.render(); await ui.waitFor(() => ui.text().includes('90.00'))
      ui.state.hold = true; await ui.cycle(); await ui.flush()
      if (change === 'hidden') await ui.visibility('hidden')
      else { ui.state.denied = true; await ui.render(ui.otherPrincipal) }
      ui.release(); await ui.flush(); await ui.flush()
      assert.equal(ui.text().includes('90.00'), false)
      assert.equal(ui.dom.window.document.querySelector('[data-native-summary-result]'), null)
    } finally { await ui.close() }
  }
})

test('formatting retains every exact decimal digit in English and Czech', () => {
  assert.equal(formatNativeSummaryAmount('999999999999999999.99', 'en-GB'), '999,999,999,999,999,999.99')
  assert.equal(formatNativeSummaryAmount('0.001', 'cs').replaceAll('\u00a0', ' '), '0,001')
})
