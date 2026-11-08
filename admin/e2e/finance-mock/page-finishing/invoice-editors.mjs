import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { invoiceBrowser } from './invoice-browser.mjs'
import { verifyInvoiceRecovery } from './invoice-recovery.mjs'
import { assertAdvertisedCoverage } from '../../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'

const baseRevision = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_INVOICE_BASE === '1'
const output = resolve(process.env.FINANCE_EVIDENCE_DIR, base ? 'before' : 'after')
await mkdir(output, { recursive: true })
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const sourceRevision = base ? baseRevision : git('rev-parse', 'HEAD')
const sourceTree = git('rev-parse', `${sourceRevision}^{tree}`)
const status = git('status', '--porcelain')
const server = await startBusinessServer({ cacheName: `invoice-editors-${base ? 'base' : 'after'}`,
  immutableRevision: base ? baseRevision : undefined })
const receipts = [], flows = []
let browser, current
let passed = false
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const ui = await invoiceBrowser(page, output, receipts, width)
    current = ui
    const { start, click, press, ready, capture, records } = ui
    const editLines = () => press('button_2075', 'invoice_lines')
    await start()
    await click('Next page', 'invoices')
    await page.getByText('Page 2 of 2', { exact: true }).waitFor()
    const pagedRecord = page.locator('.finance-records').getByRole('button').first()
    const recordLabel = await pagedRecord.getAttribute('aria-label')
    await pagedRecord.click()
    await page.getByRole('button', { name: /^Back from / }).waitFor()
    await page.getByRole('button', { name: /^Back from / }).click()
    await ready('invoices')
    await page.getByRole('button', { name: recordLabel, exact: true }).waitFor()
    flows.push({ width, flow: 'list-paging-detail-back' })
    await start()
    await click('New invoice', 'invoice_new')
    await capture('invoice_new')
    await page.getByLabel('Due date', { exact: true }).fill('')
    await press('button_942', 'invoice_new')
    await capture('invoice_new-invalid')
    await page.getByLabel('Due date', { exact: true }).fill('2026-11-18')
    await editLines()
    await capture('invoice_lines')
    await page.getByLabel('Quantity', { exact: true }).nth(1).fill('')
    await press('button_2091', 'invoice_lines')
    await capture('invoice_lines-invalid')
    await page.getByLabel('Quantity', { exact: true }).nth(1).fill('1')
    await press('button_2091', 'invoice_draft')
    assert.equal((await records()).business.invoices.inv015.lines.length, 2)
    flows.push({ width, flow: 'header-line-invalid-recovery-save' })
    for (const variant of ['remainder', 'design']) {
      const name = `invoice_${variant}`
      await start()
      await click('New invoice', 'invoice_new')
      await editLines()
      await press(variant === 'remainder' ? 'button_2081' : 'button_2088', base
        ? variant === 'remainder' ? 'invoice_line_removed' : 'invoice_design_only' : 'invoice_lines')
      await capture(`${name}-removed`)
      await press(variant === 'remainder' ? 'button_3420' : 'button_3458', `${name}_edit`)
      await capture(`${name}_edit`)
      const invalid = variant === 'remainder' ? page.getByLabel('Quantity', { exact: true })
        : page.getByLabel('Net · GBP', { exact: true })
      const valid = await invalid.inputValue()
      await invalid.fill('')
      await press(variant === 'remainder' ? 'button_3427' : 'button_3464', `${name}_edit`)
      await capture(`${name}_edit-invalid`)
      assert.equal(await invalid.getAttribute('aria-invalid'), 'true')
      await invalid.fill(valid)
      await page.getByLabel('Notes', { exact: true }).fill(`Keep ${variant} notes`)
      await press(variant === 'remainder' ? 'button_3427' : 'button_3464', `${name}_draft`)
      const preview = async (control, destination, parent) => {
        await press(control, destination)
        assert.ok((await page.locator('main').innerText()).includes(`Keep ${variant} notes`))
        await press('button_3450', parent)
        flows.push({ width, flow: destination })
      }
      await preview('button_3431', `${name}_draft_pdf`, `${name}_draft`)
      await press('button_3430', `${name}_issue`)
      await capture(`${name}_issue`)
      if (!base) {
        const checkpoint = await records()
        await click('Cancel', `${name}_draft`)
        assert.deepEqual(await records(), checkpoint)
        await press('button_3430', `${name}_issue`)
        flows.push({ width, flow: `${name}-issue-cancel-reopen` })
      }
      await preview('button_3435', `${name}_issue_pdf`, `${name}_issue`)
      await press('button_3434', `${name}_issued`)
      await preview('button_3439', `${name}_issued_pdf`, `${name}_issued`)
      await press('button_3438', `${name}_send`)
      await capture(`${name}_send`)
      if (!base) {
        const checkpoint = await records()
        await page.keyboard.press('Escape')
        await ready(`${name}_issued`)
        assert.deepEqual(await records(), checkpoint)
        await press('button_3438', `${name}_send`)
        flows.push({ width, flow: `${name}-send-escape-reopen` })
      }
      await preview('button_3444', `${name}_send_pdf`, `${name}_send`)
      if (base) {
        await press('button_3443', `${name}_sent`)
        await preview('button_3448', `${name}_sent_pdf`, `${name}_sent`)
        await click('Record payment', `${name}_payment`)
      } else {
        await press('button_3443', 'agent_send_done')
        await capture(`${name}_approval_recorded`)
        await click('Return to invoice', `${name}_issued`)
        await click('Record payment', `${name}_payment`)
      }
      await capture(`${name}_payment`)
      if (!base) {
        const checkpoint = await records()
        await click('Cancel', `${name}_issued`)
        assert.deepEqual(await records(), checkpoint)
        await click('Record payment', `${name}_payment`)
      }
      await press('button_3452', `${name}_payment_review`)
      await capture(`${name}_payment_review`)
      if (!base) {
        const checkpoint = await records()
        await click('Close', `${name}_payment`)
        assert.deepEqual(await records(), checkpoint)
        await press('button_3452', `${name}_payment_review`)
        flows.push({ width, flow: `${name}-payment-review-close-reopen` })
      }
      await press('button_3454', `${name}_paid`)
      const saved = await records()
      assert.equal(saved.business.invoices[saved.business.selectedInvoiceId].lines.length, 1)
      flows.push({ width, flow: `${name}-issue-send-payment-lifecycle` })
    }
    if (!base) {
      await verifyInvoiceRecovery(ui, width, flows)
      await start(true)
      await click('New invoice', 'invoice_new')
      await editLines()
      await press('button_2081', 'invoice_lines')
      await press('button_3421', 'invoice_remainder_draft')
      await press('button_3430', 'invoice_remainder_issue')
      await click('Assistant')
      await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
      await page.evaluate(() => window.__fixtureHistoryBack())
      await ready('invoice_remainder_issue')
      const inventory = await page.evaluate(async () => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
        .execute({ limit: 100 }, { signal: new AbortController().signal }))
      const census = await page.evaluate(() => window.__financeControlInventory())
      const coverage = await assertAdvertisedCoverage(page, inventory, `invoice decision ${width}`, census)
      flows.push({ width, flow: 'shared-help-webmcp-decision', coverage })
      await click('Cancel', 'invoice_remainder_draft')
    }
    await context.close()
    console.log(`Invoice ${base ? 'before' : 'after'} ${width}: ${receipts.length} capture states`)
  }
  passed = true
} catch (error) {
  await current?.failure(error)
  throw error
} finally {
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ passed, base, sourceRevision, sourceTree,
    harnessRevision: git('rev-parse', 'HEAD'), status, receipts, flows }, null, 2))
  await browser?.close()
  await server.close()
}

// Keep matching base/final captures in one bounded family reservation.
if (base && passed) {
  process.env.FINANCE_INVOICE_BASE = '0'
  await import(`${import.meta.url}?paired-final=1`)
}
