import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'

// Read-only coverage against the saved-team Finance fixture. Run locally with
// NESSIE_ADMIN_PORT and, if needed, CHROMIUM_PATH set.
assert.ok(!process.env.CI, 'Finance journey is local-only')
const port = Number(process.env.NESSIE_ADMIN_PORT)
assert.ok(Number.isInteger(port) && port >= 1024 && port < 65536, 'Set NESSIE_ADMIN_PORT to the Finance fixture port')
const origin = 'http://127.0.0.1:' + port
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })

try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const page = await context.newPage()
    const writes = []
    // Fail closed if a new UI handler turns a read or Cancel into a write.
    const network = await context.newCDPSession(page)
    await network.send('Fetch.enable', { patterns: [{ urlPattern: origin + '/api/v1/finance/*' }] })
    network.on('Fetch.requestPaused', async ({ requestId, request }) => {
      if (['GET', 'HEAD'].includes(request.method)) {
        await network.send('Fetch.continueRequest', { requestId })
      } else {
        writes.push(`${request.method} ${new URL(request.url).pathname}`)
        await network.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
      }
    })
    try {
      page.setDefaultTimeout(120_000)
      await page.goto(origin + '/api/finance-journey/start', { waitUntil: 'commit' })
      await page.waitForURL(origin + '/finance', { waitUntil: 'commit' })
      await page.goto(origin + '/finance/live/cash/receipts', { waitUntil: 'commit' })
      await page.getByRole('button', { name: 'Add receipt', exact: true }).press('Enter')
      const original = page.getByLabel(/^Original file/)
      await original.waitFor({ state: 'visible' })
      if (await page.locator('[data-phone-navigation-viewport]').count()) await waitForStackSettled(page)
      await original.and(page.locator(':enabled')).waitFor({ state: 'visible' })
      assert.equal(await original.getAttribute('type'), 'file')
      await original.focus()
      assert.equal(await original.evaluate(control => control === document.activeElement), true)
      await page.keyboard.press('Tab')
      const focusMovedWithinForm = await original.evaluate(control =>
        control.form.contains(document.activeElement) && control !== document.activeElement)
      assert.equal(focusMovedWithinForm, true)
      await page.keyboard.press('Shift+Tab')
      assert.equal(await original.evaluate(control => control === document.activeElement), true)
      await page.getByRole('button', { name: 'Cancel', exact: true }).press('Enter')
      await original.waitFor({ state: 'detached' })
      assert.equal(new URL(page.url()).pathname, '/finance/live/cash/receipts')

      await page.goto(origin + '/finance/live/cash/reports?assistant=page', { waitUntil: 'commit' })
      await page.getByRole('button', { name: /^Filters/ }).press('Enter')
      const filters = page.getByRole('dialog', { name: 'Filters' })
      const from = filters.getByLabel(/^From/)
      assert.equal(await from.getAttribute('type'), 'date')
      const apply = page.getByRole('button', { name: 'Apply period', exact: true })
      const originalFrom = await from.inputValue()
      const since = new Date(Date.parse(originalFrom + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10)
      await from.fill(since)
      const requested = page.waitForResponse(response => {
        const url = new URL(response.url())
        return url.pathname === '/api/v1/finance/cash/reports' && url.searchParams.get('since') === since
      })
      await apply.press('Enter')
      assert.equal((await requested).status(), 200)
      assert.equal(new URL(page.url()).searchParams.get('since'), since)
      assert.equal(new URL(page.url()).searchParams.get('assistant'), 'page')
      await page.getByRole('heading', { name: 'Accountant export', exact: true }).waitFor()
      assert.equal(await apply.count(), 1, 'Applying a period must leave a single date form')
      assert.equal(await apply.evaluate(control => control === document.activeElement), true)
      await filters.getByRole('button', { name: 'Close', exact: true }).press('Enter')
      await filters.waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('button', { name: 'Freeze export', exact: true }).isEnabled(), true)
      await page.getByRole('button', { name: 'Month end', exact: true }).press('Enter')
      await page.waitForURL('**/finance/live/month-end')
      const month = page.getByLabel('Month', { exact: true })
      const download = page.getByRole('button', { name: /download monthly zip/i })
      await download.waitFor()
      assert.equal(await month.getAttribute('type'), 'month')
      const originalMonth = await month.inputValue()
      // Chromium renders the picker outside the page DOM. Observe the real native call.
      await month.evaluate(input => {
        const open = input.showPicker.bind(input)
        input.showPicker = () => { open(); input.dataset.pickerOpened = 'true' }
      })
      await month.press('Enter')
      assert.equal(await month.getAttribute('data-picker-opened'), 'true')
      await page.keyboard.press('Escape')
      const changedMonth = originalMonth.endsWith('-12') ? originalMonth.slice(0, 4) + '-11' : originalMonth.slice(0, 4) + '-12'
      await month.fill(changedMonth)
      await page.waitForURL(url => url.searchParams.get('month') === changedMonth)
      await page.waitForFunction(value => document.querySelector('input[type="month"]')?.value === value, changedMonth)
      await download.focus()
      assert.equal(await download.evaluate(control => control === document.activeElement), true)
      assert.deepEqual(writes, [])
      console.log(`Passed Finance receipt, report and month-end keyboard controls at ${width} px`)
    } catch (error) {
      console.error('Finance keyboard journey failed', { width, path: new URL(page.url()).pathname,
        headings: await page.getByRole('heading').allTextContents(),
        focus: await page.evaluate(() => [document.activeElement?.tagName, document.activeElement?.getAttribute('type')]) })
      throw error
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
