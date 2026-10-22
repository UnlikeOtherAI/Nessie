import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const proofDir = process.env.NESSIE_BILLING_PRIVACY_PROOF_DIR
  ?? '/Users/dictator/Documents/Codex/2026-10-04/token-billing-proof/nessie/privacy'
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(proofDir, { recursive: true })
  for (const viewport of [
    { height: 900, name: 'desktop', width: 1280 },
    { height: 844, name: 'mobile', width: 390 },
  ]) {
    const page = await browser.newPage({ viewport, hasTouch: viewport.width < 1024 })
    page.on('pageerror', (error) => console.error(`billing privacy page error: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') console.error(`billing privacy browser error: ${message.text()}`)
    })
    page.setDefaultNavigationTimeout(120_000)
    await page.goto(`${ADMIN_URL}/e2e/billing-privacy/index.html`)
    await page.getByTestId('uoa-billing-statement').waitFor()
    await page.getByText('Standard', { exact: true }).waitFor()
    const visible = await page.locator('body').innerText()
    assert.match(visible, /Total due/)
    assert.match(visible, /Usage charges/i)
    assert.match(visible, /Example User/)
    assert.doesNotMatch(visible, /provider cost|markup|tokens|raw units|cache.write|reasoning/i)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.screenshot({ fullPage: true, path: resolve(proofDir, `${viewport.name}-credits-only.png`) })
    const statement = page.getByTestId('uoa-billing-statement')
    const seats = statement.getByLabel('Seats to purchase')
    await statement.getByRole('button', { name: 'Change plan', exact: true }).click()
    if (!process.argv.includes('--before')) {
      assert.equal(await seats.getAttribute('aria-invalid'), 'true')
      const errorId = await seats.getAttribute('aria-describedby')
      assert.ok(errorId)
      const error = statement.locator(`#${errorId}`)
      assert.equal(await error.getAttribute('role'), 'alert')
      assert.match(await error.getAttribute('class') ?? '', /text-xs/)
      assert.match(await error.getAttribute('class') ?? '', /text-\[color:var\(--danger-text\)\]/)
      assert.deepEqual(await page.evaluate(() => (window.__billingActionCalls ?? [])), [],
        'an invalid seat quantity does not start a hosted billing action')
      assert.equal(await page.evaluate((input) => input.nextElementSibling?.id, await seats.elementHandle()), errorId,
        'seat quantity error is rendered directly beneath its input')
    }
    await page.screenshot({ fullPage: true, path: resolve(proofDir, `${viewport.name}-fixed-seats-invalid.png`) })
    await page.close()
  }
  console.log(`Billing privacy screenshots: ${proofDir}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
