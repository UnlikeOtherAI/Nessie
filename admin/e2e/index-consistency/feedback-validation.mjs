import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = resolve(process.env.FEEDBACK_VALIDATION_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/feedback-validation'))
const expectInline = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    const page = await browser.newPage({ locale: 'en-GB', viewport: { width, height }, hasTouch: width === 390 })
    await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=feedback&state=short&native=1`, {
      timeout: 120_000, waitUntil: 'domcontentloaded',
    })
    await page.getByRole('button', { name: 'Send feedback', exact: true }).waitFor({ timeout: 120_000 })
    await page.getByRole('button', { name: 'Send feedback', exact: true }).click()
    const dialog = page.getByRole('dialog')
    const submit = dialog.getByRole('button', { name: 'Send feedback', exact: true })
    assert.equal(await submit.isDisabled(), !expectInline)
    if (expectInline) {
      await submit.click()
      assert.equal(await dialog.getByLabel('Title', { exact: false }).getAttribute('aria-invalid'), 'true')
      assert.equal(await dialog.getByLabel('Details', { exact: false }).getAttribute('aria-invalid'), 'true')
      await dialog.getByRole('alert').getByText('Required', { exact: true }).first().waitFor()
    }
    await page.screenshot({ path: resolve(screenshots, `feedback-required-validation-${width}.png`), fullPage: true })
    await page.close()
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
