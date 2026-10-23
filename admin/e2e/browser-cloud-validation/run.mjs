import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(process.env.NESSIE_BROWSER_CLOUD_VALIDATION_SCREENSHOTS
  ?? resolve(REPO_ROOT, 'e2e/screenshots/browser-cloud-validation'))
const before = process.argv.includes('--before')
await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
const viewports = [{ name: 'desktop-1280', width: 1280, height: 900 },
  { name: 'phone-390', width: 390, height: 844 }]
try {
  await mkdir(output, { recursive: true })
  for (const viewport of viewports) {
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } })
    await page.goto(`${ADMIN_URL}/e2e/browser-cloud-validation/index.html`, { waitUntil: 'domcontentloaded' })
    const connection = page.getByTestId('connection')
    const connectionForm = connection.locator('form')
    const connect = connectionForm.locator('button[type="submit"]')
    if (!before) await connect.click()
    else assert.equal(await connect.isDisabled(), true, 'baseline blocks an empty API key at the button')
    if (!before) {
      const key = connectionForm.locator('input[type="password"]')
      assert.equal(await key.getAttribute('aria-invalid'), 'true')
      const errorId = await key.getAttribute('aria-describedby')
      assert.ok(errorId)
      assert.equal(await connection.locator(`#${errorId}`).getAttribute('role'), 'alert')
      assert.match(await connection.locator(`#${errorId}`).getAttribute('class'), /danger-text/u)
    }
    assert.equal(await page.evaluate(() => window.__browserCloudFormFixture.writes()), 0,
      'empty key never connects')
    await connection.screenshot({ path: resolve(output, `${viewport.name}-connection-required.png`) })

    const navigation = page.getByTestId('navigation')
    const address = navigation.getByRole('textbox', { name: 'Address' })
    await address.fill('not a URL')
    await address.press('Enter')
    if (!before) {
      assert.equal(await address.getAttribute('aria-invalid'), 'true')
      const errorId = await address.getAttribute('aria-describedby')
      assert.ok(errorId)
      assert.equal(await navigation.locator(`#${errorId}`).getAttribute('role'), 'alert')
      assert.match(await navigation.locator(`#${errorId}`).getAttribute('class'), /danger-text/u)
    }
    assert.equal(await page.getByTestId('navigation-count').innerText(), '0',
      'invalid URL never reaches the navigation callback')
    await navigation.screenshot({ path: resolve(output, `${viewport.name}-invalid-address.png`) })
    await page.close()
  }
  console.log(`Browser cloud validation checks passed; screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
