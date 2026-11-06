import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const dataRoot = resolve(REPO_ROOT, 'admin/src/components/features/finance/data')
const manifest = JSON.parse(await readFile(resolve(dataRoot, 'manifest.json'), 'utf8'))
const selected = process.env.FINANCE_SCREENS?.split(',')
const ids = selected ?? Object.keys(manifest.titles)
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the worktree')
await mkdir(output, { recursive: true })
const server = await startAdmin()
const browser = await launchBrowser()
const results = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const requests = []
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    for (const id of ids) {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`, { timeout: 180_000 })
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('heading', { name: manifest.titles[id], exact: true }).first().waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading mock screen' }).waitFor({ state: 'detached' })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false, `${id}: overflow at ${width}`)
      await page.screenshot({ path: resolve(output, `${id}-${width}.png`), fullPage: true, animations: 'disabled' })
      results.push({ id, width, status: 'rendered' })
    }
    assert.deepEqual(errors, [], `Runtime errors at ${width}`)
    assert.deepEqual(requests, [], 'Finance mocks must not call the backend')
    await context.close()
  }
  // Continuous journeys use the same routed component and in-memory mock store.
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=receipt_review`)
  await page.getByRole('button', { name: 'Mark ready', exact: true }).click()
  await page.locator('[data-finance-screen="receipt_ready_unlinked"]').waitFor()
  await page.getByRole('button', { name: 'Reset mock data', exact: true }).click()
  await page.getByRole('button', { name: 'All mock screens', exact: true }).click()
  await page.locator('[data-finance-screen="review_map"]').waitFor()
  await page.close()
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ revision: process.env.FINANCE_SOURCE_REVISION, results }, null, 2))
  console.log(`${results.length} Finance mock layouts rendered; no backend requests`)
} finally {
  await browser.close()
  await stopProcess(server)
}
