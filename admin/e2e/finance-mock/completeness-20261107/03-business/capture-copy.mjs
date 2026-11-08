import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../../navigation/lib/config.mjs'
import { startSourceServer } from './source-server.mjs'

// Evidence supplement: bring the finding's below-fold paragraph into view.
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the worktree')
await mkdir(output, { recursive: true })
const server = await startSourceServer()
const browser = await launchBrowser()
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  if (health.status !== 200 || !(await health.text()).includes('@vite/client')) throw new Error('Fixture is unhealthy')
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=invoice_new`, { timeout: 180_000 })
    const copy = page.getByText('This sample also includes Printed handbook', { exact: false })
    await copy.waitFor()
    await copy.scrollIntoViewIfNeeded()
    await page.screenshot({ path: resolve(output, `business-copy-detail-${width}.png`), animations: 'disabled' })
    await page.close()
  }
} finally {
  await browser.close()
  await server.close()
}
