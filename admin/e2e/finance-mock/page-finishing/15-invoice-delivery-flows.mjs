import assert from 'node:assert/strict'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { assertAdvertisedCoverage } from '../../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'

/** Ordinary financial controls, with direct route entry only for provider-owned recovery examples. */
export const runInvoiceDeliveryFlows = async ({ page, width, start, wait, click, button, capture, receipts, base }) => {
  const records = () => page.evaluate(async () => {
    const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
    let records
    updateFinanceMock(session => { records = structuredClone(session.records); return session })
    return records
  })
  const dialog = () => page.getByRole('dialog')
  const back = async id => { await page.getByRole('button', { name: /^Back from / }).click(); await wait(id) }
  const dismiss = async id => { await dialog().getByRole('button', { name: 'Close', exact: true }).click(); await wait(id) }
  await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link',
    { name: 'Invoices', exact: true }).click()
  await wait('invoices')
  await page.getByRole('row', { name: /INV-014/ }).click(); await wait('invoice')
  await click('Credit or cancel', 'invoice_cancel')
  if (!base) assert.match(await dialog().innerText(), /Payments remain in history/)
  await click('Prepare credit note', 'invoice_credit')
  await dialog().getByLabel('Credit amount · GBP', { exact: true }).fill('100.00')
  await dialog().getByLabel('Reason', { exact: true }).fill('Customer kept GB SAMPLE 001\nReduced project scope')
  await click('Review credit note', 'invoice_credit_review')
  await capture('credit-review-100')
  if (!base) {
    assert.match(await dialog().innerText(), /Credit: £100.00/)
    await click('Edit credit', 'invoice_credit')
    assert.equal(await dialog().getByLabel('Credit amount · GBP', { exact: true }).inputValue(), '100.00')
    await click('Review credit note', 'invoice_credit_review')
    await page.keyboard.press('Escape'); await wait('invoice_credit')
    assert.equal(await dialog().getByLabel('Credit amount · GBP', { exact: true }).inputValue(), '100.00')
    await dismiss('invoice_cancel'); await dismiss('invoice')
    assert.equal(Object.keys((await records()).business.credits).length, 0)
    await click('Credit or cancel', 'invoice_cancel')
    await click('Prepare credit note', 'invoice_credit')
    await dialog().getByLabel('Credit amount · GBP', { exact: true }).fill('100.00')
    await dialog().getByLabel('Reason', { exact: true }).fill('Customer kept GB SAMPLE 001\nReduced project scope')
    await click('Ask agent to prepare the credit', 'agent_credit')
    assert.equal(Object.keys((await records()).business.credits).length, 0)
    assert.match(await page.locator('[data-finance-screen="agent_credit"]').innerText(), /Reduced project scope/)
    await start('invoice')
    await click('Credit or cancel', 'invoice_cancel')
    await click('Prepare credit note', 'invoice_credit')
    await dialog().getByLabel('Credit amount · GBP', { exact: true }).fill('100.00')
    await dialog().getByLabel('Reason', { exact: true }).fill('Agreed £100 reduction')
    await click('Review credit note', 'invoice_credit_review')
    await click('Confirm credit note', 'invoice')
    const credits = Object.values((await records()).business.credits)
    assert.equal(credits.length, 1); assert.equal(credits[0].totalMinor, -10000)
    await click('Credit invoice', 'invoice_credit')
    assert.equal(await button('Review credit note').count(), 1)
    await dismiss('invoice_cancel')
    await dismiss('invoice')
    receipts.push({ width, flow: 'credit-edit-dismiss-agent-confirm-reopen', result: 'one £100 credit; no dismissal commit' })
  }

  await start('invoice_draft')
  await click('Preview', 'invoice_preview')
  await click('Ask agent for a PDF', 'invoice_pdf_request')
  await capture('pdf-request-from-preview')
  if (!base) assert.match(await dialog().innerText(), /INV-015/)
  await dismiss('invoice_preview')
  await click('Issue invoice', 'invoice_issue')
  await capture('issue-from-preview')
  await click('Keep as draft', 'invoice_preview')
  assert.equal((await records()).business.invoices.inv015.status, 'draft')
  await click('Issue invoice', 'invoice_issue')
  await click('Issue invoice', 'invoice_issued')
  await click('Cancel invoice', 'invoice_015_cancel')
  await dialog().getByLabel('Reason', { exact: true }).fill('')
  await button('Cancel invoice').click(); await wait('invoice_015_cancel')
  await capture('cancel-invalid-reason')
  if (!base) assert.equal(await dialog().getByLabel('Reason', { exact: true }).getAttribute('aria-invalid'), 'true')
  await click('Keep invoice', 'invoice_issued')
  assert.equal((await records()).business.invoices.inv015.status, 'issued')
  await click('Cancel invoice', 'invoice_015_cancel')
  await dialog().getByLabel('Reason', { exact: true }).fill('Duplicate customer order')
  await click('Cancel invoice', 'invoice_015_cancelled')
  assert.equal((await records()).business.invoices.inv015.cancellationReason, 'Duplicate customer order')
  receipts.push({ width, flow: 'preview-pdf-cancel-issue-invalid-cancel-keep-confirm', result: 'one retained cancellation reason' })

  await start('preferences')
  await page.locator('[data-finance-node="section_2488"]').click(); await wait('invoice_settings')
  await page.getByLabel('Payment instructions', { exact: true }).fill('Use the invoice reference.\nQuote GB SAMPLE 001 exactly.')
  await page.getByLabel('Business address', { exact: true }).fill('10 Example Street\nLondon\nUnited Kingdom')
  await capture('settings-multiline')
  await back('preferences')
  assert.equal((await records()).business.settings.input_2476, 'Pay to Northstar Studio using the invoice reference.')
  await page.locator('[data-finance-node="section_2488"]').click(); await wait('invoice_settings')
  assert.equal(await page.getByLabel('Payment instructions', { exact: true }).inputValue(),
    'Pay to Northstar Studio using the invoice reference.')
  await page.getByLabel('Payment instructions', { exact: true }).fill('Keep GB SAMPLE 001\nUse the invoice reference.')
  await click('Save invoice details', 'preferences')
  await page.locator('[data-finance-node="section_2488"]').click(); await wait('invoice_settings')
  assert.equal(await page.getByLabel('Payment instructions', { exact: true }).inputValue(),
    'Keep GB SAMPLE 001\nUse the invoice reference.')
  receipts.push({ width, flow: 'settings-back-save-reopen', result: 'Back discarded; Save retained exact multiline prose' })

  for (const [failed, reconnect, composer, uncertain] of [
    ['invoice_delivery_failed', 'invoice_mailbox_reconnect', 'agent_send', 'invoice_delivery_uncertain'],
    ['reminder_failed', 'reminder_mailbox_reconnect', 'agent_reminder', 'reminder_uncertain'],
  ]) {
    await start(failed)
    await click(base ? 'Reconnect the same connection' : 'Review mailbox connection', reconnect)
    await click(base ? 'Connection restored · review retained request' : 'Return to retained request', composer)
    // Recovery must not manufacture a local approval or a sent email.
    assert.deepEqual((await records()).business.deliveries, {})
    await start(uncertain)
    await click('Check existing outcome', composer)
    assert.deepEqual((await records()).business.deliveries, {})
    receipts.push({ width, flow: `${failed}-connection-and-uncertain`, result: 'retained review; no approval fabricated' })
  }
  if (base) return
  // Shared assistant/WebMCP uses the existing fixture and the same modal-owned controls.
  await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=invoice_credit&assistant=1`,
    { waitUntil: 'domcontentloaded' })
  await wait('invoice_credit')
  await button('Assistant').click()
  await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
  await page.evaluate(() => window.__fixtureHistoryBack()); await wait('invoice_credit')
  const inventory = await page.evaluate(async () => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
    .execute({ limit: 100 }, { signal: new AbortController().signal }))
  assert.equal(inventory.status, 'observed')
  const census = await page.evaluate(() => window.__financeControlInventory())
  const coverage = await assertAdvertisedCoverage(page, inventory, `invoice credit ${width}`, census)
  assert.ok(inventory.value.controls.some(control => control.name === 'Credit amount · GBP'))
  await dismiss('invoice')
  receipts.push({ width, flow: 'shared-help-webmcp', result: 'one shared help rail; active dialog controls advertised', coverage })
}
