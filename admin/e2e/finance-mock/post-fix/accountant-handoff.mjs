import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const base = process.env.FINANCE_HANDOFF_BASE === '1'
const baseline = 'd9c982071c'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = base ? git('rev-parse', baseline) : git('rev-parse', 'HEAD')
const results = { revision, tree: git('rev-parse', revision + '^{tree}'), dirty: git('status', '--porcelain'),
  base, host: process.env.COMPUTERNAME, states: [], flows: [] }
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: 'accountant-handoff-' + (base ? 'before' : 'after'),
  immutableRevision: base ? revision : undefined })
let browser, active
try {
  const response = await fetch(ADMIN_URL + '/e2e/finance-mock/index.html')
  assert.ok(response.ok && (await response.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    console.log(`${base ? 'Baseline' : 'Final'} credit documents at ${width}`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', acceptDownloads: true })
    const page = await context.newPage(), errors = [], requests = []
    active = page; page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const settled = () => page.evaluate(async () => {
      await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
      await document.fonts.ready
    })
    const ready = async id => { await screen(id).waitFor(); await settled() }
    const button = label => page.getByRole('button', { name: label, exact: true })
    const click = async (label, id) => { await button(label).click(); if (id) await ready(id) }
    const field = label => (['Records', 'File format', 'Columns'].includes(label)
      ? screen('agent_export') : page).getByLabel(label, { exact: true })
    const records = () => page.evaluate(async () => {
      let value
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      updateFinanceMock(current => { value = structuredClone(current.records); return current })
      return value
    })
    const capture = async name => {
      await settled(); await page.mouse.move(0, 0)
      const scroll = page.locator('.admin-page-body:visible, [role="dialog"] .overflow-y-auto:visible')
      await scroll.evaluateAll(items => items.forEach(item => { item.scrollTop = 0 }))
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      await scroll.evaluateAll(items => items.forEach(item => { item.scrollTop = item.scrollHeight }))
      await page.screenshot({ path: resolve(output, `${name}-lower-${width}.png`), animations: 'disabled' })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      results.states.push({ name, width, path: await page.locator('main[data-pathname]').getAttribute('data-pathname') })
    }
    const openCredit = async () => {
      if (await button('Credit invoice').isVisible()) await click('Credit invoice', 'invoice_credit')
      else { await click('Credit or cancel', 'invoice_cancel'); await click('Prepare credit note', 'invoice_credit') }
    }


    const menu = async name => {
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
        await click('Finance menu'); await settled()
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
      await ready(name.toLowerCase())
    }
    const download = async name => {
      const pending = page.waitForEvent('download'); await click('Download file')
      const item = await pending, path = resolve(output, name + '-' + width + '-' + item.suggestedFilename())
      await item.saveAs(path); await ready('agent_file_downloaded')
      const bytes = await readFile(path), text = bytes.toString('utf8').replace(/^\uFEFF/, '')
      const retained = await page.evaluate(async () => {
        let text
        const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
        updateFinanceMock(current => { text = current.records.agents.exports[current.records.agents.selectedExportId].blob.text(); return current })
        return text
      })
      assert.equal(text, retained.replace(/^\uFEFF/, ''))
      return text
    }
    await page.goto(ADMIN_URL + '/e2e/finance-mock/index.html?entry=menu&assistant=1')
    await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
    await menu('Invoices'); await field('Search invoices').fill('INV-014')
    await page.getByRole('button', { name: /INV-014 · Oak & Co/ }).click(); await ready('invoice')
    await openCredit(); await field('Credit amount · GBP').fill('120.00'); await field('Reason').fill('Handoff credit')
    await page.getByRole('checkbox', { name: 'Tax breakdown reviewed', exact: true }).check()
    await field('Net reduction').fill('100.00'); await field('Tax reduction').fill('20.00')
    await field('Supporting receipt (optional)').selectOption('office')
    await click('Review credit note', 'invoice_credit_review'); await click('Confirm credit note', 'invoice')
    await menu('Receipts'); await click('Add receipt manually', 'receipt_manual')
    const control = id => screen('receipt_manual').locator('#finance-' + id)
    await control('input_307').fill('Handoff supplier'); await control('input_308').fill('HANDOFF-PURCHASE-CREDIT')
    await control('select_306').selectOption('Credit note')
    await control('input_312').fill('10.00'); await control('input_313').fill('2.00'); await control('input_314').fill('12.00')
    await click('Save for review', 'receipt_saved')
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click(); await settled()
    await menu('Receipts'); await field('Search receipts').fill('HANDOFF-PURCHASE-CREDIT')
    await page.getByRole('button', { name: /HANDOFF-PURCHASE-CREDIT/ }).click(); await ready('receipt_review')
    await click('Mark ready', 'receipt_ready_unlinked')
    await menu('Reports'); await click('Ask agent for a report or export', 'agent_export')
    if (!base) {
      await field('Columns').selectOption('Reference only')
      await field('Records').selectOption('Accountant handoff')
      assert.equal(await field('Columns').count(), 0)
      await field('File format').selectOption('XLSX'); await click('Create file', 'agent_export')
      await page.getByRole('alert').waitFor(); await capture('handoff-format-invalid')
    } else await field('Records').selectOption('Current report')
    await field('File format').selectOption('JSON'); await capture('handoff-editor')
    await click('Cancel', 'reports')
    await click('Ask agent for a report or export', 'agent_export')
    await field('Records').selectOption(base ? 'Current report' : 'Accountant handoff')
    await field('File format').selectOption('JSON'); await click('Create file', 'agent_export_done')
    await capture('handoff-ready'); await click('Preview file', 'agent_file'); await capture('handoff-preview')
    if (!base) {
      await page.evaluate(() => {
        const original = URL.createObjectURL
        window.__restoreHandoffDownload = () => { URL.createObjectURL = original }
        URL.createObjectURL = () => { throw new Error('Injected download refusal') }
      })
      await click('Download file', 'agent_file')
      await screen('agent_file').getByText('The download did not finish. Retry this file.').waitFor()
      await capture('handoff-download-failed'); await page.evaluate(() => window.__restoreHandoffDownload())
      const retry = page.waitForEvent('download'); await click('Retry download')
      const item = await retry; await item.saveAs(resolve(output, 'retry-' + width + '.json'))
      await ready('agent_file_downloaded'); await click('Return to result', 'agent_export_done')
      await click('Preview file', 'agent_file')
    }
    const json = JSON.parse(await download('handoff-json'))
    if (!base) {
      assert.equal(json.kind, 'accountant'); assert.equal(json.credits[0].reason, 'Handoff credit')
      assert.equal(json.credits[0].original.reference, 'INV-014')
      assert.deepEqual(json.credits[0].lines, [{ originalLineId: 'design', netMinor: -10000, taxMinor: -2000 }])
      const receipt = json.receipts.find(row => row.values.reference === 'HANDOFF-PURCHASE-CREDIT')
      assert.equal(receipt.documentSign, -1); assert.equal(receipt.values.total, '12.00')
      assert.equal(receipt.sourceBytes, 'not-included')
      assert.equal(json.receipts.find(row => row.id === 'office').movementId, 'office')
      assert.equal(json.movements.find(row => row.id === 'office').reference, 'OL-1082')
      assert.ok(json.allocations.some(row => row.recordId === 'inv014'))
      assert.ok(json.statements.some(row => row.id === 'statement-october'))
      await capture('handoff-downloaded')
    } else assert.equal(json.kind, 'report')
    await click('Return to result', 'agent_export_done'); await click('Request another file', 'agent_export')
    await field('Records').selectOption(base ? 'Current report' : 'Accountant handoff')
    await field('File format').selectOption('CSV'); await click('Create file', 'agent_export_done')
    await click('Preview file', 'agent_file')
    const csv = await download('handoff-csv')
    assert.match(csv, /recordType/)
    if (!base) { assert.match(csv, /HANDOFF-PURCHASE-CREDIT/); assert.match(csv, /credit-inv014-1/); assert.match(csv, /statement-october/) }
    await capture('handoff-csv-downloaded')
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    results.flows.push({ width, result: base ? 'report export only; no joined handoff choice'
      : 'ordinary credit/purchase creation, format refusal and Cancel, joined JSON/CSV byte downloads and retry' })
    await context.close()
  }
  results.outcome = base ? 'baseline observations' : 'acceptance passed'
} catch (error) {
  if (active) {
    await active.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await active.locator('body').innerText()}`).catch(() => {})
  }
  throw error
} finally {
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  await browser?.close(); await server.close()
}
