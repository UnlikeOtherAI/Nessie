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
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage()
    const errors = [], requests = []
    page.on('pageerror', error => { errors.push(String(error)); console.error(error) })
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const at = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?assistant=1&screen=${id}`, { timeout: 180_000 })
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByText('Loading mock screen', { exact: true }).waitFor({ state: 'detached' })
      await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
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
    assert.equal(await page.getByText('Chat about this page', { exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Close panel', exact: true }).count(), 0)
    if (width === 390) await invoke('help_show', { mode: 'help' })
    const rail = page.locator('[data-testid="help-rail"]:visible')
    await rail.getByText('Reports count each transaction once.', { exact: false }).waitFor()
    await page.screenshot({ path: resolve(output, `overview-help-${width}.png`), animations: 'disabled' })
    await rail.getByText('Assistant', { exact: true }).click()
    await rail.getByRole('button', { name: 'Try again', exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `overview-chat-${width}.png`), animations: 'disabled' })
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
    results.push({ width, flows: ['shared Help', 'automatic Chat recovery', 'no-guidance Chat',
      'native WebMCP inspect/fill/click', 'stale ref rejection'], errors, backendRequests: requests })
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

