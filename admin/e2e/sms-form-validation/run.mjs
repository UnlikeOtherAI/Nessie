import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = resolve(process.env.SMS_FIELD_VALIDATION_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/sms-form-validation'))
const expectInline = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    const page = await browser.newPage({ locale: 'en-GB', viewport: { width, height }, hasTouch: width === 390 })
    page.on('pageerror', (error) => console.error('SMS requirement fixture page error:', error))
    await page.goto(`${ADMIN_URL}/e2e/sms-form-validation/index.html?surface=requirement`, {
      timeout: 120_000, waitUntil: 'domcontentloaded',
    })
    const group = page.getByRole('group', { name: 'Business entity type', exact: true })
    await group.waitFor({ timeout: 120_000 })
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('alert').getByText('Required', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('write-count').textContent(), 'Writes: 0')
    if (expectInline) {
      assert.equal(await group.getAttribute('aria-invalid'), 'true')
      const describedBy = await group.getAttribute('aria-describedby')
      assert.ok(describedBy)
      assert.equal(await page.locator(`[id="${describedBy}"]`).textContent(), 'Required')
    } else assert.notEqual(await group.getAttribute('aria-invalid'), 'true')
    await page.screenshot({ path: resolve(screenshots, `requirement-short-choice-${width}.png`), fullPage: true })
    await page.close()
  }

  for (const [width, height] of [[1280, 900], [390, 844]]) {
    const page = await browser.newPage({ locale: 'en-GB', viewport: { width, height }, hasTouch: width === 390 })
    page.on('pageerror', (error) => console.error('SMS address fixture page error:', error))
    await page.goto(`${ADMIN_URL}/e2e/sms-form-validation/index.html?surface=address`, {
      timeout: 120_000, waitUntil: 'domcontentloaded',
    })
    await page.getByRole('button', { name: 'Add a business address', exact: true }).click()
    const save = page.getByRole('button', { name: 'Save address', exact: true })
    if (expectInline) {
      assert.equal(await save.isEnabled(), true)
      await save.click()
      await page.getByText('Required', { exact: true }).first().waitFor()
      assert.equal(await page.locator('[aria-invalid="true"]').count(), 5)
    } else assert.equal(await save.isDisabled(), true)
    assert.equal(await page.evaluate(() => window.smsValidationFixture.posts.length), 0)
    await page.screenshot({ path: resolve(screenshots, `business-address-empty-${width}.png`), fullPage: true })
    await page.close()
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
