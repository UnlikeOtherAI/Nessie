import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { chooseDraftTab } from '../finance-drafts/journeys.mjs'
import { verifyReturnedReceipt } from './employee-receipt-resend.mjs'
import { verifyReceiptLines } from './receipt-lines.mjs'
import { verifyStatementPeriod } from './statement-period.mjs'

assert.ok(!process.env.CI, 'Finance journey is local-only')
const port = Number(process.env.NESSIE_ADMIN_PORT)
assert.ok(Number.isInteger(port) && port >= 1024 && port < 65536,
  'Set NESSIE_ADMIN_PORT to the running Finance fixture admin port')
const origin = 'http://127.0.0.1:' + port
const start = origin + '/api/finance-journey/start'
const discovery = await fetch(origin + '/api/auth/providers', { signal: AbortSignal.timeout(30_000) })
assert.equal(discovery.status, 200, 'Provider discovery is available before sign-in')
assert.deepEqual((await discovery.json()).data, [])
const unauthenticated = await fetch(origin + '/api/v1/finance/native/context', { signal: AbortSignal.timeout(30_000) })
assert.equal(unauthenticated.status, 401, 'The real Finance context requires a signed session')
const crossSiteLaunch = await fetch(start, { headers: { 'Sec-Fetch-Site': 'cross-site' },
  signal: AbortSignal.timeout(30_000) })
assert.equal(crossSiteLaunch.status, 404, 'The local fixture does not start a session for a cross-site browser')
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 }, hasTouch: width === 390, acceptDownloads: true,
    })
    const page = await context.newPage()
    const fileRequests = []
    page.on('response', response => {
      const path = new URL(response.url()).pathname
      if (path.startsWith('/api/v1/finance/drafts/evidence')) fileRequests.push({
        method: response.request().method(), status: response.status(), path,
      })
    })
    try {
      page.setDefaultTimeout(45_000)
      await page.goto(start, { waitUntil: 'domcontentloaded', timeout: 120_000 })
      await page.waitForURL(origin + '/finance', { timeout: 120_000 })
      await verifyStatementPeriod(page, origin)
      await page.goto(origin + '/finance', { waitUntil: 'domcontentloaded' })
      await verifyReceiptLines(page, width)
      await page.goto(origin + '/finance', { waitUntil: 'domcontentloaded' })
      await page.locator('[data-nessie-finance-navigation]:visible').getByRole('link', { name: 'Invoices', exact: true }).click()
      if (new URL(page.url()).searchParams.get('tab') !== 'drafts') {
        const tab = page.getByRole('tab', { name: 'Drafts', exact: true })
        const picker = page.getByRole('button', { name: 'Invoices', exact: true })
        await tab.or(picker).first().waitFor()
        if (await tab.isVisible()) await tab.click()
        else { await picker.click(); await page.getByRole('option', { name: 'Drafts', exact: true }).click() }
      }
      const retained = page.getByRole('button', { name: 'Resume draft', exact: true }).first()
      await retained.waitFor()
      await retained.click()
      const name = page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first()
      await name.waitFor()
      assert.equal(await name.inputValue(), 'Harbour Studio Ltd')
      await page.getByText('Current Clients record: Harbour Studio', { exact: true }).waitFor()
      await chooseDraftTab(page, 'Linked evidence')
      await page.getByText('work-acceptance.txt', { exact: true }).waitFor()
      const viewer = page.getByTestId('attachment-viewer')
      await page.getByRole('button', { name: 'Preview file', exact: true }).click()
      await viewer.getByText('Harbour Studio accepted the fixture work.').waitFor()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        viewer.getByRole('button', { name: 'Download work-acceptance.txt', exact: true }).click({ timeout: 12_000 }),
      ])
      assert.equal(download.suggestedFilename(), 'work-acceptance.txt')
      const stream = await download.createReadStream()
      const chunks = []
      for await (const chunk of stream) chunks.push(chunk)
      assert.equal(Buffer.concat(chunks).toString('utf8'), 'Harbour Studio accepted the fixture work.\n')
      await page.keyboard.press('Escape')
      await viewer.waitFor({ state: 'detached' })
      const saved = page.getByText('Saved to Finance.', { exact: true })
      const draftPath = new URL(page.url()).pathname.replace('/finance/live/', '/api/v1/finance/')
      const commit = async action => {
        const [result] = await Promise.all([
          page.waitForResponse(response => response.request().method() === 'PUT'
            && new URL(response.url()).pathname === draftPath),
          action(),
        ])
        assert.equal(result.status(), 200)
        await saved.waitFor()
      }
      await page.getByRole('button', { name: 'Choose existing file', exact: true }).click()
      await page.getByRole('button', { name: 'Choose a ticket', exact: true }).click()
      await page.getByRole('textbox', { name: 'Search by title or number…', exact: true }).fill('Harbour Studio design notes')
      await page.getByRole('option', { name: /Harbour Studio design notes/ }).click()
      await page.getByRole('button', { name: /Preview file design-notes\.txt/ }).click()
      await viewer.getByText('Harbour Studio signed off the design notes.').waitFor()
      await commit(() => viewer.getByRole('button', { name: 'Link this file', exact: true }).click())
      await viewer.waitFor({ state: 'detached' })
      await page.getByText('design-notes.txt', { exact: true }).waitFor()
      await commit(() => page.getByRole('button', { name: 'Remove link', exact: true }).last().click())
      await page.getByText('work-acceptance.txt', { exact: true }).waitFor()
      await chooseDraftTab(page, 'Document')
      const terms = page.getByRole('textbox', { name: 'Payment terms', exact: true })
      const statement = 'Fixture payment terms verified at ' + width + ' px'
      await commit(() => terms.fill(statement))
      await page.reload()
      await terms.waitFor()
      assert.equal(await terms.inputValue(), statement)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      process.stdout.write('Passed real Finance receipt lines, original preview and download, and draft at ' + width + ' px\n')
    } catch (error) {
      console.error('Finance journey failed at ' + width + ' px',
        { url: page.url(), linkedEvidenceRequests: fileRequests.slice(-12) })
      throw error
    } finally { await context.close() }
  }
  await verifyReturnedReceipt(browser, origin)
} finally { await browser.close() }
