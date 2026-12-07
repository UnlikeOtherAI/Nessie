import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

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
    await context.route('**/api/finance/**', route => {
      const request = route.request()
      if (['GET', 'HEAD'].includes(request.method())) return route.continue()
      writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
      return route.abort()
    })
    try {
      page.setDefaultTimeout(45_000)
      page.setDefaultNavigationTimeout(120_000)
      await page.goto(origin + '/api/finance-journey/start', { waitUntil: 'domcontentloaded' })
      await page.waitForURL(origin + '/finance')
      await page.goto(origin + '/finance/live/cash/receipts', { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: 'Add receipt', exact: true }).press('Enter')
      const original = page.getByLabel(/^Original file/)
      assert.equal(await original.getAttribute('type'), 'file')
      await original.focus()
      await page.keyboard.press('Tab')
      assert.equal(await original.evaluate(control => control.form.contains(document.activeElement) && control !== document.activeElement), true)
      await page.keyboard.press('Shift+Tab')
      assert.equal(await original.evaluate(control => control === document.activeElement), true)
      await page.getByRole('button', { name: 'Cancel', exact: true }).press('Enter')
      await original.waitFor({ state: 'detached' })
      assert.equal(new URL(page.url()).pathname, '/finance/live/cash/receipts')

      await page.goto(origin + '/finance/live/cash/reports?assistant=page', { waitUntil: 'domcontentloaded' })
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
        return url.pathname === '/api/finance/cash/reports' && url.searchParams.get('since') === since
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
      await month.press('ArrowUp')
      await page.waitForURL(url => url.searchParams.has('month'))
      const changedMonth = await month.inputValue()
      assert.notEqual(changedMonth, originalMonth)
      assert.equal(new URL(page.url()).searchParams.get('month'), changedMonth)
      await download.focus()
      assert.equal(await download.evaluate(control => control === document.activeElement), true)
      assert.deepEqual(writes, [])
      console.log(`Passed Finance receipt and report keyboard controls at ${width} px`)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
