#!/usr/bin/env node
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { createOnboardingFixtures, verdicts } from '../mailbox-onboarding/fixtures.mjs'
import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'

const mode = process.env.FORM_VALIDATION_MODE === 'before' ? 'before' : 'after'
const output = resolve(process.env.FORM_VALIDATION_SHOTS_DIR
  ?? `${homedir()}/.nessie/testing/comms-form-validation/${mode}`)
const chromiumPath = process.env.CHROMIUM_PATH?.trim() || undefined
const assert = (condition, message) => { if (!condition) throw new Error(message) }

const run = async () => {
  await mkdir(output, { recursive: true })
  const admin = await startAdmin()
  const browser = withShellBoot(await chromium.launch(
    { ...(chromiumPath ? { executablePath: chromiumPath } : {}), headless: true }))
  try {
    for (const [device, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
      const fixture = createOnboardingFixtures()
      fixture.scriptConnects([verdicts.bothLegsMissing])
      const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height }, hasTouch: width === 390 })
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'mailbox-validation-screenshots')
        class QuietWebSocket extends EventTarget {
          static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
          readyState = QuietWebSocket.OPEN
          close() { this.readyState = QuietWebSocket.CLOSED; this.dispatchEvent(new Event('close')) }
          send() {}
        }
        window.WebSocket = QuietWebSocket
      })
      await context.route('**/api/**', (route, request) => fixture.respond(route, request))
      const page = await context.newPage()
      const dialogAt = async () => page.getByRole('dialog', { name: 'Connect email', exact: true })
      const screenshot = async (state) => page.screenshot({
        animations: 'disabled', fullPage: true, path: resolve(output, `mailbox-${state}-${device}.png`),
      })
      try {
        await page.goto(`${adminUrl}/settings/accounts`, { timeout: 120_000 })
        await page.getByRole('button', { name: 'Connect email' }).click({ timeout: 120_000 })
        const dialog = await dialogAt()
        await dialog.waitFor()

        await screenshot('address-empty-before-submit')
        if (mode === 'after') await dialog.getByRole('button', { name: 'Continue' }).click()
        if (mode === 'after') {
          assert(await dialog.getByLabel('Email').getAttribute('aria-invalid') === 'true',
            `${device}: empty email did not expose an inline field error`)
          await dialog.getByText('Enter a valid email address.', { exact: true }).waitFor()
        }
        await screenshot('address-empty-after-submit')
        await dialog.getByPlaceholder('name@company.com').fill('person@example.com')
        await dialog.getByRole('button', { name: 'Continue' }).click()

        await dialog.getByRole('heading', { name: 'Enter your password' }).waitFor()
        await screenshot('password-empty-before-submit')
        const connect = dialog.getByRole('button', { exact: true, name: 'Connect' })
        if (mode === 'after') await connect.click()
        if (mode === 'after') {
          assert(await dialog.getByLabel('Password').getAttribute('aria-invalid') === 'true',
            `${device}: empty password did not expose an inline field error`)
          await dialog.getByText('Required', { exact: true }).waitFor()
        }
        await screenshot('password-empty-after-submit')
        await dialog.getByLabel('Password').fill('correct horse')
        await connect.click()

        await dialog.getByRole('heading', { name: 'Where does this mail live?' }).waitFor()
        await screenshot('server-empty-before-submit')
        if (mode === 'after') await connect.click()
        if (mode === 'after') {
          assert(await dialog.getByLabel('Mail server').getAttribute('aria-invalid') === 'true',
            `${device}: empty mail server did not expose an inline field error`)
          await dialog.getByText('Required', { exact: true }).waitFor()
        }
        await screenshot('server-empty-after-submit')
      } finally {
        await context.close()
      }
      process.stdout.write(`Captured ${mode} mailbox validation states at ${width}px: ${output}\n`)
    }
  } finally {
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
