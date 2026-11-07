import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR')
await mkdir(output, { recursive: true })
const base = process.env.FINANCE_CAPTURE_BASE === '1'
const server = await startFinanceMockServer()
const browser = await launchBrowser()
const results = []
try {
  for (const width of [390, 768, 1024, 1280]) for (const theme of ['nessie', 'midnight']) {
    // Default desktop/phone Nessie states already belong to the full sweep.
    if (theme === 'nessie' && [390, 1280].includes(width)) continue
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    for (const id of ['receipt_failed', 'card_payment_recorded', 'agent_send']) {
      const page = await context.newPage()
      const requests = [], errors = []
      page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
      page.on('pageerror', error => errors.push(String(error)))
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}&theme=${theme}`, {
        waitUntil: 'domcontentloaded', timeout: 180_000,
      })
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading mock screen' }).waitFor({ state: 'detached' })
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false)
      if (!base) {
        const clippedTitle = await page.locator('h1').first().evaluate(node =>
          node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1)
        assert.equal(clippedTitle, false, `${id}: complete title at ${width}/${theme}`)
        if (id === 'receipt_failed') await page.getByRole('alert').filter({ hasText: 'The image could not be read' }).waitFor()
        if (id === 'agent_send') {
          assert.equal(await page.getByLabel('Message', { exact: true }).evaluate(node =>
            node.tagName === 'TEXTAREA' && node.scrollHeight <= node.clientHeight + 1), true)
        }
      }
      await page.screenshot({ path: resolve(output, `${id}-${width}-${theme}.png`), animations: 'disabled' })
      assert.deepEqual(requests, [])
      assert.deepEqual(errors, [])
      results.push({ id, width, theme, status: base ? 'baseline-captured' : 'verified' })
      await page.close()
    }
    await context.close()
  }
} finally {
  await browser.close()
  await server.close()
}
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
await writeFile(resolve(output, 'variants-results.json'), JSON.stringify({ revision, results }, null, 2))
console.log(`${results.length} viewport/theme states ${base ? 'captured' : 'verified'}`)
