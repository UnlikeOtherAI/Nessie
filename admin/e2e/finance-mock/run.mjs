import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'
import { verifyFinanceJourneys } from './journeys.mjs'

const dataRoot = resolve(REPO_ROOT, 'admin/src/components/features/finance/data')
const manifest = JSON.parse(await readFile(resolve(dataRoot, 'manifest.json'), 'utf8'))
const selected = process.env.FINANCE_SCREENS?.split(',')
const ids = selected ?? Object.keys(manifest.titles)
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the worktree')
await mkdir(output, { recursive: true })
const server = await startFinanceMockServer()
const browser = await launchBrowser()
const results = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const errors = []
    const requests = []
    for (const id of ids) {
      // Match the shared browser harness: a fresh page releases the previous
      // module graph and dev-server connection before the next layout loads.
      const page = await context.newPage()
      page.on('pageerror', error => { errors.push(String(error)); console.error(`Finance browser: ${error}`) })
      page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
      page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`, {
        timeout: 180_000, waitUntil: 'domcontentloaded',
      })
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('heading').first().waitFor()
      await page.getByRole('status').filter({ hasText: /Loading (mock screen|page)/ }).waitFor({ state: 'detached' })
      const brokenImages = await page.locator('img').evaluateAll(async images => {
        await Promise.all(images.map(image => image.decode().catch(() => undefined)))
        return images.filter(image => !image.naturalWidth).map(image => image.alt)
      })
      assert.deepEqual(brokenImages, [], `${id}: source images must load`)
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false, `${id}: overflow at ${width}`)
      await page.screenshot({ path: resolve(output, `${id}-${width}.png`), fullPage: true, animations: 'disabled' })
      results.push({ id, width, status: 'rendered' })
      await page.close()
      if (results.length % 50 === 0) console.log(`Finance layouts checked: ${results.length}`)
    }
    assert.deepEqual(errors, [], `Runtime errors at ${width}`)
    assert.deepEqual(requests, [], 'Finance mocks must not call the backend')
    await context.close()
  }
  const journeys = process.env.FINANCE_CAPTURE_ONLY === '1' ? [] : await verifyFinanceJourneys(browser, ADMIN_URL, output)
  await writeFile(resolve(output, selected ? 'focused-results.json' : 'results.json'), JSON.stringify({ revision: process.env.FINANCE_SOURCE_REVISION,
    results, journeys }, null, 2))
  console.log(`${results.length} Finance mock layouts rendered; no backend requests`)
} finally {
  await browser.close()
  await server.close()
}
