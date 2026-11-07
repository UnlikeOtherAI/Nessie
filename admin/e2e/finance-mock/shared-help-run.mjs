import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the worktree')
await mkdir(output, { recursive: true })
const server = await startFinanceMockServer()
const browser = await launchBrowser()
const results = []
const baseline = process.env.FINANCE_CAPTURE_BASE === '1'
try {
  for (const width of [1280, 390]) {
    console.log(`Finance shared flows at ${width}px`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const errors = [], requests = []
    page.on('pageerror', error => { errors.push(String(error)); console.error(error) })
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const at = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?assistant=1&screen=${id}`, { timeout: 180_000 })
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByText('Loading mock screen', { exact: true }).waitFor({ state: 'detached' })
      await page.locator('nav[aria-label="Finance"]').waitFor({ state: 'attached' })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
      await page.evaluate(() => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
        .execute({}, { signal: new AbortController().signal }))
    }
    const invoke = (name, input = {}) => page.evaluate(async ([name, input]) => {
      const tool = window.__financeNativeTools.get(`nessie_site_agent.${name}`)
      return tool.execute(input, { signal: new AbortController().signal })
    }, [name, input])
    const inspect = async () => {
      const result = await invoke('page_inspect')
      assert.equal(result.status, 'observed', JSON.stringify(result))
      return result.value
    }
    await at('overview')
    if (!baseline) {
      assert.equal(await page.getByText('Chat about this page', { exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Close panel', exact: true }).count(), 0)
    }
    if (width === 390 || baseline) await invoke('help_show', { mode: 'help' })
    const rail = page.locator('[data-testid="help-rail"]:visible')
    if (baseline) await rail.getByRole('button', { name: 'Try again', exact: true }).waitFor()
    else await rail.getByText('Reports count each transaction once.', { exact: false }).waitFor()
    await page.waitForTimeout(350)
    await page.locator('nav[aria-label="Finance"]').waitFor({ state: 'attached' })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: resolve(output, `overview-help-${width}.png`), animations: 'disabled' })
    if (baseline) {
      await invoke('help_show', { mode: 'chat' })
    } else await rail.getByText('Assistant', { exact: true }).click()
    await rail.getByRole('button', { name: 'Try again', exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `overview-chat-${width}.png`), animations: 'disabled' })
    if (baseline) { await context.close(); continue }
    await at('account')
    assert.equal(await page.getByText('Chat about this page', { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Assistant', exact: true }).click()
    await page.locator('[data-testid="help-rail"]:visible').getByRole('button', { name: 'Try again', exact: true }).waitFor()
    await at('receipt_filters')
    if (width === 1280) {
      const close = page.locator('[data-testid="help-rail"]:visible').getByRole('button', { name: 'Hide help', exact: true })
      if (await close.count()) await close.click()
    }
    let snapshot = await inspect()
    const supplier = snapshot.controls.find(control => control.name === 'Supplier' && control.operations.includes('fill'))
    assert.ok(supplier, JSON.stringify(snapshot.controls))
    const oldRef = supplier.ref
    assert.equal((await invoke('page_fill', { fields: [{ ref: supplier.ref, value: 'WebMCP supplier' }] })).status, 'dispatched')
    await assert.doesNotReject(() => page.getByLabel('Supplier', { exact: true }).inputValue()
      .then(value => assert.equal(value, 'WebMCP supplier')))
    snapshot = await inspect()
    const clear = snapshot.controls.find(control => control.name === 'Clear filters')
    assert.ok(clear)
    assert.equal((await invoke('page_click', { ref: clear.ref })).status, 'dispatched')
    await page.waitForFunction(() => document.querySelector('input[id]')?.value !== 'WebMCP supplier')
    assert.equal((await invoke('page_fill', { fields: [{ ref: oldRef, value: 'stale edit' }] })).status, 'failed')
    snapshot = await inspect()
    const filters = snapshot.controls.find(control => control.name === 'Filters')
    assert.ok(filters)
    assert.equal((await invoke('page_click', { ref: filters.ref })).status, 'dispatched')
    await page.locator('[data-finance-screen="receipt_filters"]').waitFor()
    assert.equal(await page.getByLabel('Supplier', { exact: true }).inputValue(), 'OfficeLab')
    assert.equal((await invoke('page_scroll', { direction: 'down', amount: 500 })).status, 'dispatched')
    snapshot = await inspect()
    const currency = snapshot.controls.find(control => control.name === 'Currency')
    assert.ok(currency, JSON.stringify(snapshot.controls))
    assert.equal((await invoke('page_select', { ref: currency.ref, value: 'EUR' })).status, 'dispatched')
    assert.equal(await page.getByLabel('Currency', { exact: true }).inputValue(), 'EUR')
    assert.equal((await invoke('page_scroll', { direction: 'down', amount: 500 })).status, 'dispatched')
    await at('overview_customise')
    const hideHelp = page.locator('[data-testid="help-rail"]:visible').getByRole('button', { name: 'Hide help', exact: true })
    if (await hideHelp.count()) {
      await hideHelp.click()
      await page.locator('[data-testid="help-rail"]:visible').waitFor({ state: 'hidden' })
    }
    await page.getByRole('checkbox', { name: 'Receipts needing review', exact: true }).scrollIntoViewIfNeeded()
    snapshot = await inspect()
    const checkbox = snapshot.controls.find(control => control.role === 'checkbox' && control.name === 'Receipts needing review')
    assert.ok(checkbox)
    let checked = await invoke('page_click', { ref: checkbox.ref })
    if (checked.status === 'failed' && checked.error === 'stale_target') {
      // A view mutation retires observations. The model must inspect again;
      // never retry a dispatched or uncertain action with an old reference.
      snapshot = await inspect()
      const fresh = snapshot.controls.find(control => control.role === 'checkbox' && control.name === 'Receipts needing review')
      assert.ok(fresh)
      assert.notEqual(fresh.ref, checkbox.ref)
      checked = await invoke('page_click', { ref: fresh.ref })
    }
    assert.equal(checked.status, 'dispatched', JSON.stringify(checked))
    assert.equal(await page.getByRole('checkbox', { name: 'Receipts needing review', exact: true }).isChecked(), false)
    await page.getByText('Receipts needing review', { exact: true }).click()
    assert.equal(await page.getByRole('checkbox', { name: 'Receipts needing review', exact: true }).isChecked(), true)
    results.push({ width, flows: ['shared Help', 'automatic Chat recovery', 'no-guidance Chat',
      'native WebMCP inspect/fill/click/select/scroll/checkbox', 'stale ref rejection'], errors, backendRequests: requests })
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [])
    await context.close()
  }
  await writeFile(resolve(output, 'shared-help-results.json'), JSON.stringify(results, null, 2))
  console.log('Shared Finance Help, automatic Chat and native WebMCP flows passed at both widths')
} finally {
  await browser.close()
  await server.close()
}

