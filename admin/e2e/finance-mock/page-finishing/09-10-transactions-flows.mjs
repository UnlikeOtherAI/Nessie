import assert from 'node:assert/strict'
import { assertAdvertisedCoverage } from '../../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'

export const transactionFinishingFlows = async ui => {
  const { width, base, screen, wait, start, capture, flows } = ui
  const record = (name, extra = {}) => {
    flows.push({ width, name, ...extra })
    console.log(`${width}px: ${name}`)
  }
  const click = async name => {
    let control = ui.page.getByRole('button', { name, exact: true })
    if (!await control.count() && await ui.page.getByRole('button', { name: 'More', exact: true }).count()) {
      await ui.page.getByRole('button', { name: 'More', exact: true }).click()
      control = ui.page.getByRole('menuitem', { name, exact: true })
    }
    await control.click()
  }
  const node = async id => ui.page.locator(`[data-finance-node="${id}"]:not([inert] *)`).filter({ visible: true }).click()
  const field = label => ui.page.getByLabel(label, { exact: true })
  const read = () => ui.page.evaluate(async () => {
    const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
    let result
    updateFinanceMock(current => { result = current; return current })
    return JSON.parse(JSON.stringify(result))
  })
  const menu = async name => {
    if (width === 390 && !await ui.page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
      await click('Finance menu')
    }
    await ui.page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
    await wait(name.toLowerCase())
  }
  const ordinary = async name => {
    await start()
    await menu(name)
  }
  const row = async text => {
    const table = ui.page.getByRole('row').filter({ hasText: text }).first()
    if (await table.count()) await table.click()
    else await ui.page.locator('button[data-finance-node]').filter({ hasText: text }).first().click()
  }
  const back = () => ui.page.getByRole('button', { name: /^Back from / }).click()
  const closeTask = async target => {
    await ui.page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
    await wait(target)
  }

  await ordinary('Transactions')
  await field('Search transactions').fill('OL-1082')
  await row(/OfficeLab/); await wait('transaction')
  await click('Edit transaction'); await wait('transaction_edit')
  await field('Note').fill('Evidence detour retained')
  await click('Manage receipt evidence'); await wait('transaction_evidence')
  await click('Return to transaction'); await wait('transaction_edit')
  assert.equal(await field('Note').inputValue(), 'Evidence detour retained')
  await field('Amount · GBP').fill('0')
  await click('Save changes')
  assert.equal(await field('Amount · GBP').getAttribute('aria-invalid'), 'true')
  record('edit-invalid', { images: await capture('edit-invalid') })
  await click('Cancel'); await wait('transaction')
  await click('Edit transaction'); await wait('transaction_edit')
  assert.notEqual(await field('Note').inputValue(), 'Evidence detour retained')
  await field('Note').fill('Saved transaction note')
  await click('Save changes'); await wait('transaction')
  assert.equal((await read()).records.ledger.movements?.office?.note
    ?? (await read()).records.movements.office.note, 'Saved transaction note')
  record('ordinary edit, evidence return, invalid correction, Cancel and saved reopen')

  await click('Add location'); await wait('transaction_location')
  await field('Place').fill('London office')
  await ui.page.keyboard.press('Escape'); await wait('transaction')
  await click('Add location'); await wait('transaction_location')
  assert.notEqual(await field('Place').inputValue(), 'London office')
  await field('Place').fill('London office')
  await click('Save location'); await wait('transaction')
  await click('Add location'); await wait('transaction_location')
  assert.equal(await field('Place').inputValue(), 'London office')
  await click('Remove location'); await wait('transaction')
  await click('Add location'); await wait('transaction_location')
  assert.equal(await field('Place').inputValue(), '')
  await closeTask('transaction')
  record('location Escape, Save, Remove, reopen and Close')

  await ordinary('Transactions')
  await click('New transaction'); await wait('transaction_new')
  await field('Payee or payer').fill('Transaction finishing purchase')
  await field('Reference').fill('FINISH-09-10')
  await click('Manage receipt evidence'); await wait('new_transaction_evidence')
  await click('Return to transaction'); await wait('transaction_new')
  assert.equal(await field('Reference').inputValue(), 'FINISH-09-10')
  await field('Amount · GBP').fill('0')
  await click('Save transaction')
  assert.equal(await field('Amount · GBP').getAttribute('aria-invalid'), 'true')
  record('new-invalid', { images: await capture('new-invalid') })
  await field('Amount · GBP').fill('19.25')
  await click('Save transaction'); await wait('transaction')
  await screen('transaction').getByText('FINISH-09-10', { exact: true }).waitFor()
  record('new editor ordinary doorway, evidence detour, invalid amount and committed readback')

  await ordinary('Transactions')
  await click('Filters'); await wait('transaction_filters')
  await click('Apply filters'); await wait('transactions_filtered')
  record('transactions_filtered', { images: await capture('transactions-filtered-applied') })
  if (!base) {
    await screen('transactions_filtered').getByText('Minimum absolute amount', { exact: true }).waitFor()
    await screen('transactions_filtered').getByText('Maximum absolute amount', { exact: true }).waitFor()
  }
  await click('Change filters'); await wait('transaction_filters')
  await field('Minimum amount').fill('200.00')
  await click('Apply filters')
  assert.equal(await field('Maximum amount').getAttribute('aria-invalid'), 'true')
  await back(); await wait('transactions')
  await click('Filters'); await wait('transaction_filters')
  assert.equal(await field('Minimum amount').inputValue(), '120.00')
  await click('Clear filters'); await wait('transactions')
  await field('Search transactions').fill('no-such-purchase')
  await ui.page.getByText('No matching records.', { exact: true }).waitFor()
  await click('Clear search'); await wait('transactions')
  record('applied labelled filters, invalid range, Back discards draft, clear/search recovery')

  await ui.page.getByRole('tab', { name: 'Calendar', exact: true }).click(); await wait('transaction_calendar')
  for (const day of ['1', '2', '3', '17']) {
    await ui.page.getByRole('button', { name: day, exact: true }).click(); await wait('transactions_calendar_day')
    record(`calendar-day-${day}`, { images: ['2', '17'].includes(day) ? await capture(`calendar-day-${day}`) : [] })
    if (day === '17') await screen('transactions_calendar_day').getByText('No Main-account transactions on this day.', { exact: true }).waitFor()
    if (day === '3') {
      await row(/OfficeLab refund/); await wait('refund')
      if (!base) {
        await ui.page.keyboard.press('Escape'); await wait('transactions_calendar_day')
        assert.equal(Boolean((await read()).records.business.allocations['office-refund-link']?.linked), false)
      } else { await back(); await wait('credit_note'); await start('transactions_calendar_day') }
    }
    await click('Back to calendar'); await wait('transaction_calendar')
  }
  record('calendar 1/2/3/empty date and refund dismissal preserve day selection')

  await start('tags')
  await node('section_3564'); await wait('transactions_tag_travel')
  for (const [name, id] of [['Train', 'travel_train'], ['Bus', 'travel_bus'], ['Taxi', 'travel_taxi']]) {
    await row(new RegExp(name)); await wait(id)
    assert.match(await screen(id).innerText(), /tag Business travel/)
    await click('Return to tagged transactions'); await wait('transactions_tag_travel')
  }
  await click('Back to tags'); await wait('tags')
  record('travel tag doorway, all three records and Back retain the complete tag association')

  await ordinary('Transactions')
  await field('Search transactions').fill('OL-1082')
  await ui.page.getByRole('checkbox').check()
  await field('Search transactions').fill('SP224A')
  await ui.page.getByRole('checkbox').check()
  await click('Select transactions'); await wait('transaction_bulk')
  await click('Review changes'); await wait('transaction_bulk_confirm')
  record('transaction_bulk_confirm', { images: await capture('bulk-confirm-selected') })
  await click('Cancel'); await wait(base ? 'transactions' : 'transaction_bulk')
  assert.equal((await read()).records.collections.selected.transactions.length, 0)
  if (!base) await back()
  await wait('transactions')
  await field('Search transactions').fill('OL-1082'); await ui.page.getByRole('checkbox').check()
  await field('Search transactions').fill('SP224A'); await ui.page.getByRole('checkbox').check()
  await click('Select transactions'); await wait('transaction_bulk')
  await click('Review changes'); await wait('transaction_bulk_confirm')
  await click('Apply changes'); await wait('transaction_bulk_done')
  await click('Review unchanged entry'); await wait('transaction')
  record('bulk ordinary selection, Cancel clears only selection, reopen Apply and unchanged-entry recovery')

  await start('credit_note')
  await click('Link refund transaction'); await wait('refund')
  if (!base) { await closeTask('credit_note'); await click('Link refund transaction'); await wait('refund') }
  await click('Link refund'); await wait('credit_note')
  await click('View linked refund · £12.00'); await wait('refund')
  record('refund-linked', { images: await capture('refund-linked') })
  assert.equal(Boolean((await read()).records.business.allocations['office-refund-link']?.linked), true)
  record('refund Close does not allocate; explicit Link and linked readback')

  await start('eurotrain_conflict')
  await click('Use latest tags'); await wait('eurotrain_latest')
  assert.match(await screen('eurotrain_latest').innerText(), /ET-432/)
  await click('Continue reviewing Eurotrain'); await wait('receipt_fx')
  record('guarded latest-tag result reached through its existing decision')

  await start('templates')
  if (base) { await node('section_2223'); await wait('income_new') }
  else {
    await row(/Consulting payment/); await wait('template_income')
    await click('Use income template'); await wait('income_new')
  }
  await field('Date').fill('2026-11-08')
  await field('Amount · GBP').fill('0'); await click('Record income')
  if (!base) assert.equal(await field('Amount · GBP').getAttribute('aria-invalid'), 'true')
  record('income-invalid', { images: await capture('income-invalid') })
  await field('Amount · GBP').fill('333.25')
  await click('Record income'); await wait('income_saved')
  record('income compact invalid and corrected Save through existing template')

  await start('business_accounts')
  await click('Add child account'); await wait('child_account_new')
  await click('Create child account'); await wait('child_account')
  await click('Record cash purchase'); await wait('child_transaction_new')
  await field('Amount · GBP').fill('0'); await click('Record purchase')
  if (!base) assert.equal(await field('Amount · GBP').getAttribute('aria-invalid'), 'true')
  record('child-invalid', { images: await capture('child-invalid') })
  await field('Amount · GBP').fill('11.50'); await click('Record purchase'); await wait('child_transactions')
  assert.match(await screen('child_transactions').innerText(), /11.50/)
  record('child purchase invalid and corrected Save; scoped record and balance')

  await ordinary('Transactions')
  await click('Transfer money between accounts'); await wait('transfer_new')
  await field('Amount sent · GBP').fill('0')
  await click('Review transfer')
  if (!base) assert.equal(await field('Amount sent · GBP').getAttribute('aria-invalid'), 'true')
  record('transfer-invalid', { images: await capture('transfer-invalid') })
  await field('Amount sent · GBP').fill('20.00'); await click('Review transfer'); await wait('transfer_confirm')
  await click('Edit amounts'); await wait('transfer_new')
  assert.equal(await field('Amount sent · GBP').inputValue(), '20.00')
  record('transfer invalid, review Back and retained amounts')

  if (!base) {
    await start('transactions', 'transactions', true)
    await ui.page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
    const inventory = await ui.page.evaluate(async () => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
      .execute({ limit: 100 }, { signal: new AbortController().signal }))
    const census = await ui.page.evaluate(() => window.__financeControlInventory())
    const coverage = await assertAdvertisedCoverage(ui.page, inventory, `transaction toolbar ${width}`, census)
    const search = inventory.value.controls.find(control => control.name === 'Search transactions')
    assert.ok(search)
    const filled = await ui.page.evaluate(async ref => window.__financeNativeTools.get('nessie_site_agent.page_fill')
      .execute({ fields: [{ ref, value: 'OL-1082' }] }, { signal: new AbortController().signal }), search.ref)
    assert.equal(filled.status, 'dispatched')
    assert.equal(await field('Search transactions').inputValue(), 'OL-1082')
    record('shared WebMCP toolbar coverage and real search fill', { coverage })
  }
}
