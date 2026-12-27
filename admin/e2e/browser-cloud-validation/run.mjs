import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(process.env.NESSIE_BROWSER_CLOUD_VALIDATION_SCREENSHOTS
  ?? resolve(REPO_ROOT, 'e2e/screenshots/browser-cloud-validation'))
const before = process.argv.includes('--before')
const reuseExisting = process.env.NESSIE_BROWSER_CLOUD_VALIDATION_REUSE_SERVER === '1'
if (!reuseExisting) await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting })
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
      const project = connectionForm.locator('#cloud-browser-project-id')
      const required = async (field) => {
        assert.equal(await field.getAttribute('aria-invalid'), 'true')
        const errorId = await field.getAttribute('aria-describedby')
        assert.equal(errorId, `${await field.getAttribute('id')}-error`)
        const error = connection.locator(`#${errorId}`)
        assert.equal(await error.getAttribute('role'), 'alert')
        assert.match(await error.getAttribute('class'), /danger-text/u)
      }
      await required(key)
      await required(project)
      assert.ok(await key.evaluate(input => document.activeElement === input))
      assert.equal(await connection.getByRole('alert').count(), 2)
      await key.fill('fixture-only')
      await required(project)
      assert.equal(await key.getAttribute('aria-describedby'), null)
      await project.fill('   ')
      await connect.click()
      await required(project)
      assert.ok(await project.evaluate(input => document.activeElement === input))
      assert.equal(await connection.getByRole('alert').count(), 1)
      await project.fill('example-project')
      assert.equal(await connection.getByRole('alert').count(), 0)
      await key.fill('')
      await connect.click()
      await required(key)
      assert.equal(await project.getAttribute('aria-describedby'), null)
    }
    assert.equal(await page.evaluate(() => window.__browserCloudFormFixture.writes()), 0,
      'neither missing field can start a connection')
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
