import assert from 'node:assert/strict'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height } })
    try {
      await context.route('**/api/**', route => route.fulfill({ status: 401, body: '{}' }))
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(`${ADMIN_URL}/e2e/live-verification/index.html`, { timeout: 120_000 })
      await page.getByText('Paused after 3 failures', { exact: true }).waitFor()
      await page.getByText('The scheduled agent run failed.', { exact: true }).waitFor()
      await page.getByText('Live-blocked', { exact: true }).waitFor()
      await page.getByText('Needs a device', { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: /accept without verification/i }).count(), 0)
      await page.getByRole('button', { name: 'Check again' }).click()
      await page.getByText('Delivery options returned HTTP 503.', { exact: true }).waitFor()
      await page.getByText('Live check failed', { exact: true }).waitFor()
      const address = page.getByRole('textbox', { name: 'Deployed site' })
      assert.equal(await address.inputValue(), 'https://staging.example.test')
      await address.fill('http://staging.example.test')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await page.getByText(/Your last saved settings are still in use/).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: sideways overflow`)
      assert.deepEqual(errors, [])
      console.log(`Live verification and trigger circuit rendered at ${width}px`)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
