import assert from 'node:assert/strict'

/** Exercise the four remaining compact proposal families through their ordinary record doorways. */
export const exerciseCompactScenarios = async ({ page, width, mode, wait, click, menu, capture, close,
  snapshot, flows }) => {
  const row = text => page.getByRole('row').filter({ hasText: text })
    .or(page.getByRole('button', { name: new RegExp(text) })).first().click()
  const dialog = async id => {
    assert.equal(await page.getByRole('dialog').count(), mode === 'after' ? 1 : 0, id)
    if (mode === 'after') {
      assert.ok(await page.locator('[data-finance-background][inert]').count(), id)
      const duplicates = await page.locator('[id]').evaluateAll(elements => elements.map(element => element.id)
        .filter((id, index, ids) => ids.indexOf(id) !== index))
      assert.deepEqual(duplicates, [], id)
    }
  }
  await menu('Reports'); await wait('reports'); await row('Custom analysis'); await wait('analysis')
  await click('Ask agent to build a chart'); await wait('agent_chart'); await dialog('agent_chart')
  await capture('chart-proposal', 'agent_chart')
  await close(); await wait('analysis')
  await click('Ask agent to build a chart'); await wait('agent_chart')
  await click('Preview chart'); await wait('analysis_chart')
  flows.push({ width, name: 'chart proposal Close, reopen, Preview through ordinary analysis doorway' })

  const openCredit = async () => {
    await click('Credit or cancel'); await wait('invoice_cancel')
    await click('Prepare credit note'); await wait('invoice_credit')
    await page.getByLabel('Credit amount · GBP', { exact: true }).fill('125.00')
    await page.getByLabel('Reason', { exact: true }).fill('Částečně zrušeno')
    await click('Ask agent to prepare the credit'); await wait('agent_credit')
  }
  await menu('Invoices'); await wait('invoices')
  await page.getByLabel('Search invoices', { exact: true }).fill('INV-014'); await row('INV-014'); await wait('invoice')
  await openCredit(); await dialog('agent_credit'); await capture('credit-proposal', 'agent_credit')
  const closeCredit = async () => {
    await close(); await wait('invoice_credit')
    await close(); await wait('invoice_cancel')
    await close(); await wait('invoice')
  }
  if (mode === 'after') await closeCredit()
  else { await click('Change request'); await wait('agent_request') }
  assert.equal(Object.keys((await snapshot()).records.business.credits).length, 0)
  await menu('Invoices'); await wait('invoices')
  await page.getByLabel('Search invoices', { exact: true }).fill('INV-014'); await row('INV-014'); await wait('invoice')
  await openCredit(); await click('Review credit note'); await wait('invoice_credit_review')
  assert.equal(Object.keys((await snapshot()).records.business.credits).length, 0)
  if (mode === 'after') await closeCredit()
  else {
    await page.getByRole('dialog').last().getByRole('button', { name: 'Close', exact: true }).click()
    await wait('agent_credit'); await click('Change request'); await wait('agent_request')
  }
  flows.push({ width, name: 'credit proposal Close/reopen/Review; dismissal and review never post a credit' })

  await menu('Preferences'); await wait('preferences'); await row('Categories and tags'); await wait('categories')
  await page.getByRole('tab', { name: 'Tags', exact: true }).click(); await wait('tags')
  const beforeTags = (await snapshot()).records.movements
  await click('Ask agent to organise tags'); await wait('agent_tags'); await dialog('agent_tags')
  await capture('tag-proposal', 'agent_tags')
  await click('Keep current tags'); await wait('tags')
  assert.deepEqual((await snapshot()).records.movements, beforeTags)
  await click('Ask agent to organise tags'); await wait('agent_tags')
  await click('Apply reviewed tag rename'); await wait('tags_travel_saved')
  flows.push({ width, name: 'tag proposal Keep, reopen and explicit Apply; Keep preserves cash records' })

  await menu('Preferences'); await wait('preferences'); await row('Agent access'); await wait('agent_access')
  await page.getByRole('checkbox', { name: 'Use connected accounting tools', exact: true }).check()
  await click('Save access'); await wait('preferences')
  await menu('Receipts'); await wait('receipts')
  await page.getByLabel('Search receipts', { exact: true }).fill('OL-1082'); await row('first upload'); await wait('receipt_review')
  await click('Mark ready'); await wait('receipt_ready_linked')
  await click('Ask agent to prepare a Xero draft bill'); await wait('agent_xero'); await dialog('agent_xero')
  await capture('xero-proposal', 'agent_xero')
  await click('Keep in Nessie only'); await wait('receipt_ready_linked')
  assert.equal((await snapshot()).records.receipts.byId.office.delivery, undefined)
  await click('Ask agent to prepare a Xero draft bill'); await wait('agent_xero')
  await click('Record reviewed request'); await wait('receipt_xero_sent')
  assert.equal((await snapshot()).records.receipts.byId.office.delivery.localOnly, true)
  flows.push({ width, name: 'Xero proposal Keep/reopen/Record; real local readback without a provider call' })
}
