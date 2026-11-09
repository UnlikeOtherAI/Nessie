import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

// Complete local screenshot inputs for the user-requested page-by-page review.
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the checkout')
const assignmentPath = resolve(REPO_ROOT, 'docs/testing/finance-mock/completeness-20261107/layout/assignments.json')
const assignments = JSON.parse(await readFile(assignmentPath, 'utf8'))
const ids = assignments.groups.flatMap(group => group.ids)
assert.equal(new Set(ids).size, ids.length)
assert.equal(ids.length + assignments.excluded.length, 547)
await mkdir(output, { recursive: true })
const server = await startFinanceMockServer()
const browser = await launchBrowser()
const results = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const errors = [], requests = []
    for (const id of ids) {
      const page = await context.newPage()
      page.on('pageerror', error => errors.push(String(error)))
      page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
      // Vite can discover a late dependency and reload; document readiness and
      // the actual rendered page are the gate, not unrelated window load events.
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`,
        { timeout: 180_000, waitUntil: 'domcontentloaded' })
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: /Loading (mock screen|page)/ }).waitFor({ state: 'detached' })
      await page.locator('.admin-page-body').waitFor()
      await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())))
      await page.evaluate(() => document.fonts.ready)
      const dimensions = await page.evaluate(() => {
        const body = document.querySelector('.admin-page-body')
        return { height: body.clientHeight, total: body.scrollHeight,
          overflow: document.documentElement.scrollWidth > innerWidth + 2 }
      })
      const captures = []
      // Keep real viewport/scroll geometry; capture all content, not just the first fold.
      for (let offset = 0; offset < dimensions.total; offset += Math.max(1, dimensions.height - 60)) {
        await page.locator('.admin-page-body').evaluate((element, top) => { element.scrollTop = top }, offset)
        const position = await page.locator('.admin-page-body').evaluate(element => element.scrollTop)
        const filename = `${id}-${width}-${captures.length}.png`
        await page.screenshot({ path: resolve(output, filename), animations: 'disabled' })
        captures.push({ filename, scrollTop: position })
        if (position + dimensions.height >= dimensions.total - 1) break
      }
      results.push({ id, width, dimensions, captures })
      await page.close()
      if (results.length % 10 === 0) await writeFile(resolve(output, 'results.partial.json'), JSON.stringify(results))
      if (results.length % 50 === 0) console.log(`Finance layout review inputs: ${results.length}`)
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [])
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    sourceRevision: process.env.FINANCE_SOURCE_REVISION, results,
  }, null, 2))
  console.log(`Captured all ${results.length} financial page layouts, including every scroll segment`)
} finally {
  await browser.close()
  await server.close()
}
