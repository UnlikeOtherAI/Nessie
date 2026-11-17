import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createCommsFixtures } from './fixtures.mjs'
import { createCommsPage } from './page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const screenshots = resolve(process.env.COMMS_ACTIVATION_SHOTS_DIR
  || resolve(here, '..', '..', '..', 'e2e', 'screenshots', 'channel-activation-validation'))
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'

const main = async () => {
  await mkdir(screenshots, { recursive: true })
  const server = await startAdmin()
  const browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
  const fixture = createCommsFixtures()
  const { context, page } = await createCommsPage(browser, fixture, 1280, 900)
  try {
    await warmAdmin(browser, '/comms')
    await page.goto(`${adminUrl}/comms/accounts`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Add channel', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Add a channel' })
    await dialog.getByRole('button', { name: 'Choose mailbox', exact: true }).click()
    await dialog.getByRole('combobox', { name: 'Mailbox', exact: true }).selectOption(fixture.ids.mailbox)
    await dialog.getByRole('button', { name: 'Add mailbox', exact: true }).click()
    await page.waitForURL(`**/comms/accounts/${fixture.ids.mailbox}`)
    await page.getByRole('button', { name: 'Sync now', exact: true }).click()
    await page.getByRole('region', { name: 'Incoming mail' }).getByText('Up to date').waitFor()
    await page.getByLabel('Reads incoming mail as', { exact: true }).selectOption(fixture.ids.user)
    await page.getByRole('button', { name: 'Activate sending', exact: true }).click()
    const stoppedAt = page.getByLabel('Previous sender stopped at')
    const reference = page.getByLabel('Handover reference')
    if (expectInlineValidation) {
      assert.equal(await stoppedAt.getAttribute('aria-invalid'), 'true')
      assert.equal(await reference.getAttribute('aria-invalid'), 'true')
      await page.getByRole('alert').getByText('Required', { exact: true }).first().waitFor()
    } else {
      assert.equal(await stoppedAt.evaluate((input) => input.validity.valueMissing), true)
      assert.equal(await reference.evaluate((input) => input.validity.valueMissing), true)
    }
    for (const [width, name] of [[1280, 'desktop'], [390, 'phone']]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      const visibleStoppedAt = page.getByLabel('Previous sender stopped at')
      await visibleStoppedAt.waitFor()
      if (expectInlineValidation && await visibleStoppedAt.getAttribute('aria-invalid') !== 'true') {
        await page.getByRole('button', { name: 'Activate sending', exact: true }).click()
      }
      await page.screenshot({ path: resolve(screenshots, `${name}-empty-validation.png`), fullPage: true })
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByLabel('Previous sender stopped at').fill('2026-09-28T09:00')
    await page.getByLabel('Handover reference').fill('handover-test-001')
    await page.screenshot({ path: resolve(screenshots, 'desktop-handover-evidence.png'), fullPage: true })
    await page.getByRole('button', { name: 'Activate sending', exact: true }).click()
    await page.getByText('Active', { exact: true }).last().waitFor()
    assert(fixture.calls.some((call) => call.pathname.endsWith('/activate')), 'Activation request was not sent')
    await page.screenshot({ path: resolve(screenshots, 'desktop-activated.png'), fullPage: true })
    console.log(`Channel activation validation passed. Screenshots: ${screenshots}`)
  } finally {
    await context.close()
    await browser.close()
    await server.stop()
  }
}

await main()
