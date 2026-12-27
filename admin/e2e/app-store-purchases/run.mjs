import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// The iOS app and the Mac App Store build sell nothing (App Store guideline
// 3.1.1); the web, the Developer ID Mac app and Android keep every purchase.
const before = process.argv.includes('--before')
const proofDir = resolve(process.env.NESSIE_APP_STORE_PURCHASES_PROOF_DIR
  ?? resolve(tmpdir(), 'nessie-app-store-purchases'), before ? 'before' : 'after')
const purchases = [
  'Buy credits',
  'Automatic top-up',
  'Change plan',
  'Manage payment method',
  'Subscribe for $50.00/month',
  'Priority research',
  'Manage credits',
]
const kept = ['View billing cycles', 'Private research', 'Cancel private research', 'Cancel subscription']
const desktop = { height: 900, width: 1280 }
const phone = { height: 844, width: 390 }
const cases = [
  { shell: 'web', viewport: desktop, sells: true },
  { shell: 'web', viewport: phone, sells: true },
  { shell: 'mac-direct', viewport: desktop, sells: true },
  { shell: 'android', viewport: phone, sells: true },
  { shell: 'ios', viewport: phone, sells: false },
  { shell: 'mac-app-store', viewport: desktop, sells: false },
]

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(proofDir, { recursive: true })
  for (const { shell, viewport, sells } of cases) {
    const page = await browser.newPage({ viewport, hasTouch: viewport.width < 1024 })
    page.on('pageerror', (error) => console.error(`app store purchases page error: ${error.message}`))
    page.setDefaultNavigationTimeout(300_000)
    await page.goto(`${ADMIN_URL}/e2e/app-store-purchases/index.html?shell=${shell}`)
    await page.getByTestId('remaining-credits').waitFor()
    await page.getByTestId('uoa-billing-action-cancel').waitFor()
    await page.getByText('Cancel private research', { exact: true }).waitFor()
    const visible = await page.locator('main').innerText()
    if (!before) {
      const notice = page.getByTestId('billing-recovery')
      await notice.getByText('We’ve run out of tokens. AI requests can resume once a billing manager adds credits.',
        { exact: true }).waitFor()
      const next = notice.getByRole('link', { name: sells ? 'Go to billing' : 'Contact support', exact: true })
      assert.equal(await next.getAttribute('href'), sells ? '/admin/billing' : 'mailto:support@nessie.works')
      assert.equal(await notice.getByRole('link').count(), 1)
      assert.equal(await notice.getByRole('button').count(), 0)
      for (const text of kept) assert.ok(visible.includes(text), `${shell} shows ${text}`)
      for (const text of purchases) {
        assert.equal(visible.includes(text), sells, `${shell} ${sells ? 'shows' : 'hides'} ${text}`)
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
        `${shell} at ${viewport.width}px has no horizontal scroll`)
    }
    await page.screenshot({ fullPage: true, path: resolve(proofDir, `${shell}-${viewport.width}.png`) })
    await page.close()
  }
  console.log(`App Store purchases screenshots: ${proofDir}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
