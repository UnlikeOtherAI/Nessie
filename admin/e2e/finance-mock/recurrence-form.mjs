import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the checkout')
const before = process.env.FINANCE_RECURRENCE_BASE === '1'
await mkdir(output, { recursive: true })
const server = await startFinanceMockServer()
const browser = await launchBrowser()
const results = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const start = async screen => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${screen}`, { waitUntil: 'domcontentloaded' })
      await page.locator(`[data-finance-screen="${screen}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      if (width === 1280) await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
      await page.evaluate(() => document.fonts.ready)
    }
    const capture = async (screen, state) => {
      await page.screenshot({ path: resolve(output, `${screen}-${state}-${width}.png`), animations: 'disabled' })
      results.push({ screen, state, width })
    }
    for (const screen of ['schedule_weekly', 'schedule_yearly', 'schedule_custom']) {
      await start(screen)
      const count = page.getByLabel('Number of entries when limited', { exact: true })
      const date = page.getByLabel('End date when limited', { exact: true })
      assert.equal(await count.isVisible(), before)
      assert.equal(await date.isVisible(), before)
      await capture(screen, 'never')
      await page.getByLabel('Ends', { exact: true }).selectOption('After a number of entries')
      await count.fill('7')
      assert.equal(await date.isVisible(), before)
      await capture(screen, 'count')
      await page.getByLabel('Ends', { exact: true }).selectOption('On a date')
      await date.fill('2027-06-30')
      assert.equal(await count.isVisible(), before)
      await capture(screen, 'date')
      await page.getByLabel('Ends', { exact: true }).selectOption('Never')
      await page.getByLabel('Ends', { exact: true }).selectOption('After a number of entries')
      assert.equal(await count.inputValue(), '7')
      await page.getByLabel('Ends', { exact: true }).selectOption('On a date')
      assert.equal(await date.inputValue(), '2027-06-30')
    }
    for (const screen of ['template_edit', 'template_income', 'template_transfer']) {
      await start(screen)
      if (width === 390) await page.getByRole('button', { name: 'Show help', exact: true }).click()
      const guidance = page.getByRole('complementary', { name: 'Help', exact: true })
      await guidance.waitFor()
      assert.equal((await guidance.innerText()).includes('Templates do not create entries on a schedule.'), !before)
      await capture(screen, 'help')
      if (width === 390) await page.keyboard.press('Escape')
      else await guidance.getByRole('button', { name: 'Hide help', exact: true }).click()
      await guidance.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'Show help', exact: true }).click()
      await guidance.waitFor()
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [])
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({
    revision: process.env.FINANCE_SOURCE_REVISION, before, results,
  }, null, 2))
  console.log(`Verified ${results.length} recurrence and template Help states`)
} finally {
  await browser.close()
  await server.close()
}
