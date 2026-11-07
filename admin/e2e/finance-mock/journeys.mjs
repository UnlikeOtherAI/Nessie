import assert from 'node:assert/strict'
import { resolve } from 'node:path'

/** Continuous person-facing actions, independent of the catalogue render sweep. */
export const verifyFinanceJourneys = async (browser, origin, output) => {
  const outcomes = []
  for (const width of [1280, 390]) {
    console.log(`Finance continuous journeys: ${width}px`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const requests = []
    const errors = []
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    page.on('pageerror', error => errors.push(String(error)))
    const at = async id => page.locator(`[data-finance-screen="${id}"]`).waitFor()
    const start = async id => {
      await page.goto(`${origin}/e2e/finance-mock/index.html?screen=${id}`)
      await at(id)
      await page.getByRole('status').filter({ hasText: 'Loading mock screen' }).waitFor({ state: 'detached' })
    }
    const click = async (label, destination) => {
      await page.getByRole('button', { name: label, exact: true }).click()
      await at(destination)
    }
    await page.goto(`${origin}/e2e/finance-mock/index.html?entry=menu`)
    await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Overview', exact: true }).click()
    await at('overview')
    if (width === 390) {
      await page.getByRole('button', { name: 'Back to Finance', exact: true }).click()
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Overview', exact: true }).click()
      await at('overview')
    }
    outcomes.push({ width, flow: 'Finance menu to Overview' })

    await start('receipt_review')
    await page.getByLabel('Supplier', { exact: true }).fill('OfficeLab mock edit')
    await click('Save changes', 'receipt_saved')
    await click('Continue reviewing', 'receipt_review')
    assert.equal(await page.getByLabel('Supplier', { exact: true }).inputValue(), 'OfficeLab mock edit')
    await click('Mark ready', 'receipt_ready_unlinked')
    await click('Back to all receipts', 'receipts')
    assert.ok(await page.getByText('Ready', { exact: false }).count())
    await page.getByRole('button', { name: 'Reset mock data', exact: true }).click()
    await page.getByRole('button', { name: 'All mock screens', exact: true }).click()
    await at('review_map')
    await click('Finance menu', 'finance_menu')
    outcomes.push({ width, flow: 'Receipt edit, retained decision, reset and full review map' })

    await start('receipt_review')
    await page.getByLabel('Supplier', { exact: true }).fill('Temporary mock edit')
    await page.evaluate(() => window.__financeFixtureRetireTeam())
    assert.equal(await page.getByLabel('Supplier', { exact: true }).inputValue(), 'OfficeLab')
    if (width === 1280) {
      const hide = page.getByRole('button', { name: 'Hide help', exact: true })
      if (await hide.isVisible()) await hide.click()
    }
    await page.getByRole('button', { name: 'Show help', exact: true }).click()
    if (width === 390) {
      await page.getByRole('dialog').waitFor()
      await page.screenshot({ path: resolve(output, `receipt_help_open-${width}.png`), animations: 'disabled' })
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
    } else {
      await page.getByRole('heading', { name: 'Help', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Hide help', exact: true }).click()
      await page.getByRole('button', { name: 'Show help', exact: true }).click()
    }
    outcomes.push({ width, flow: 'Team retirement clears edits; Help opens and closes',
      ...(width === 390 ? { screenshot: `receipt_help_open-${width}.png`, state: 'receipt_help_open' } : {}) })

    await start('upload')
    await page.locator('input[type="file"]').setInputFiles([
      { name: 'mock-receipt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF mock fixture') },
      { name: 'mock-scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF mock fixture') },
    ])
    await page.getByText('mock-receipt.pdf, mock-scan.pdf', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `upload_selected-${width}.png`), animations: 'disabled' })
    await click('Upload 2 files', 'upload_progress')
    await click('View upload result', 'upload_partial')
    outcomes.push({ width, flow: 'Local file selection and mock partial upload',
      screenshot: `upload_selected-${width}.png`, state: 'upload_selected' })

    await start('upload')
    await page.locator('input[type="file"]').setInputFiles({ name: 'reset.pdf', mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF mock fixture') })
    await page.getByRole('button', { name: 'Reset mock data', exact: true }).click()
    assert.equal(await page.locator('input[type="file"]').evaluate(input => input.files.length), 0)

    await start('account')
    assert.equal(await page.getByText('Recorded balance', { exact: true }).evaluate(node => node.parentElement.tagName), 'DIV')

    await start('receipt_failed')
    await click('Retry processing', 'damaged_processing')
    await click('Check processing outcome', 'damaged_review')
    outcomes.push({ width, flow: 'Failed receipt recovery' })

    await start('account_restore')
    await click('Restore account', 'accounts')
    await page.getByText('Old cash box', { exact: true }).waitFor()
    outcomes.push({ width, flow: 'Restore archived account' })

    await start('invoice_draft')
    await click('Issue invoice', 'invoice_issue')
    await click('Issue invoice', 'invoice_issued')
    await click('Ask agent to send invoice', 'agent_send')
    outcomes.push({ width, flow: 'Issue invoice and open mock agent handoff' })

    await start('payment_new')
    await click('Record a new incoming payment', 'payment_create')
    await click('Record payment', 'invoice_paid')
    outcomes.push({ width, flow: 'Record mock invoice payment' })

    await start('reconcile_difference')
    await click('Match this refund', 'reconcile_ready')
    await click('Finish reconciliation', 'statement')
    outcomes.push({ width, flow: 'Resolve reconciliation difference' })

    await start('agent_request')
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '')
    await page.getByLabel('Message', { exact: true }).fill('Review the sample receipts')
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await at('agent_received')
    await click('Receipt-category proposal for three selected receipts', 'agent_review')
    await click('Apply these 2 category changes', 'agent_result')
    outcomes.push({ width, flow: 'Mock conversation and reviewed category proposal' })

    await start('agent_denied')
    await click('Choose agent access', 'agent_access')
    outcomes.push({ width, flow: 'Mock agent permission recovery' })
    assert.deepEqual(requests, [], `Mock journeys at ${width} made backend requests`)
    assert.deepEqual(errors, [], `Mock journeys at ${width} raised runtime errors`)
    await context.close()
  }
  return outcomes
}
