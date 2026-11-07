import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'
import { assertAdvertisedCoverage } from '../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the worktree')
await mkdir(output, { recursive: true })
const manifest = JSON.parse(await readFile(resolve(REPO_ROOT, 'admin/src/components/features/finance/data/manifest.json')))
const ids = process.env.FINANCE_SCREENS?.split(',') ?? Object.keys(manifest.titles)
const baseline = process.env.FINANCE_CAPTURE_BASE === '1'
const server = await startFinanceMockServer()
const browser = await launchBrowser()
const results = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    for (const id of ids) {
      const page = await context.newPage()
      const errors = [], requests = []
      page.on('pageerror', error => errors.push(String(error)))
      page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?assistant=1&screen=${id}`,
        { timeout: 180_000, waitUntil: 'domcontentloaded' })
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByText('Loading mock screen', { exact: true }).waitFor({ state: 'detached' })
      await page.locator('nav[aria-label="Finance"]').waitFor({ state: 'attached' })
      await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
      await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())))
      await page.evaluate(() => document.fonts.ready)
      let coverage
      if (!baseline) {
        assert.equal(await page.getByText('Chat about this page', { exact: true }).count(), 0, id)
        const { snapshot, inventory } = await page.evaluate(async () => {
          const tool = window.__financeNativeTools.get('nessie_site_agent.page_inspect')
          const snapshot = await tool.execute({ limit: 200 }, { signal: new AbortController().signal })
          return { snapshot, inventory: window.__financeControlInventory() }
        })
        coverage = await assertAdvertisedCoverage(page, snapshot, `${id} ${width}px`, inventory)
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false, id)
      await page.screenshot({ path: resolve(output, `${id}-${width}.png`), animations: 'disabled' })
      assert.deepEqual(errors, [], id)
      assert.deepEqual(requests, [], id)
      results.push({ id, width, coverage })
      await page.close()
      if (results.length % 50 === 0) console.log(`Finance shared-help layouts: ${results.length}`)
    }
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ revision: process.env.FINANCE_SOURCE_REVISION,
    baseline, results }, null, 2))
  console.log(`Verified ${results.length} Finance layouts${baseline ? '' : ' and native WebMCP control inventories'}`)
} finally {
  await browser.close()
  await server.close()
}
