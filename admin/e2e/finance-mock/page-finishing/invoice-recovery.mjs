import assert from 'node:assert/strict'

export const verifyInvoiceRecovery = async (ui, width, flows) => {
  const { page, start, click, press, ready, records } = ui
  await start()
  await click('New invoice', 'invoice_new')
  await page.getByLabel('Invoice reference', { exact: true }).fill('INV-EDITOR')
  const note = 'Customer note: prototype is our product. Keep this wording.'
  await page.getByLabel('Notes', { exact: true }).fill(note)
  await press('button_943', 'invoice_preview')
  assert.ok((await page.locator('main').innerText()).includes(note))
  await page.getByRole('button', { name: /^Back from / }).click()
  await ready('invoice_new')
  assert.equal(await page.getByLabel('Invoice reference', { exact: true }).inputValue(), 'INV-EDITOR')
  await press('button_2075', 'invoice_lines')
  const selected = (await records()).business.selectedInvoiceId
  const editor = async () => (await records()).business.invoiceEditors[selected].draft
  await press('button_2081', 'invoice_line_removed')
  assert.equal((await records()).business.invoices[selected].lines.length, 2)
  assert.equal((await editor()).lines.length, 1)
  await press('button_3422', 'invoice_lines')
  assert.equal((await editor()).lines.length, 2)
  await press('button_2088', 'invoice_line_removed')
  await press('button_3459', 'invoice_lines')
  assert.equal((await editor()).lines.length, 2)
  await press('button_2081', 'invoice_line_removed')
  await click('Close', 'invoice_lines')
  await page.getByRole('button', { name: /^Back from / }).click()
  await ready('invoice_new')
  assert.equal((await editor()).lines.length, 1)
  await press('button_2075', 'invoice_lines')
  await press('finance-discard-invoice', 'invoice_lines')
  assert.equal((await editor()).lines.length, 2)
  assert.equal(await page.getByLabel('Notes', { exact: true }).inputValue(), '')
  flows.push({ width, flow: 'draft-preview-back-removal-restore-both-discard' })
}
