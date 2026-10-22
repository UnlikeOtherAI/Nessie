import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const surfaces = [
  'login', 'bootstrap', 'automatic', 'secrets', 'telephone', 'apns', 'fcm',
  'status-create', 'status-schedule',
]
const selected = process.argv.find((arg) => arg.startsWith('--surface='))?.slice('--surface='.length)
if (selected && !surfaces.includes(selected)) throw new Error(`Unknown form validation surface: ${selected}`)
const baseline = process.argv.includes('--before')
const output = resolve(process.env.FORM_VALIDATION_SETTINGS_SCREENSHOTS
  ?? `${REPO_ROOT}/e2e/screenshots/form-validation-settings`)
const browser = await launchBrowser()
await assertFreshServersAvailable()
const admin = await startAdmin()
await mkdir(output, { recursive: true })
const pageErrors = []

const capture = async (page, surface, state, width) => {
  await page.screenshot({ path: resolve(output,
    `${surface}-${state}-${baseline ? 'before' : 'after'}-${width}.png`),
  fullPage: true, animations: 'disabled' })
}
const expectError = async (scope, message) => {
  if (!baseline) await scope.getByText(message, { exact: true }).first().waitFor()
}
const assertLinkedError = async (field) => {
  if (baseline) return
  assert.equal(await field.getAttribute('aria-invalid'), 'true')
  assert.ok(await field.getAttribute('aria-describedby'))
}
const noMutation = async (page) => {
  if (baseline) return
  assert.deepEqual(await page.evaluate(() => window.formValidationFixture.calls
    .filter((call) => !['/api/organization/automatic-membership', '/api/voice/telephone/profile',
      '/api/voice/telephone/calls', '/api/statuses'].includes(call.path))), [])
}

try {
  for (const surface of surfaces.filter((name) => !selected || selected === name)) {
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: width === 390 })
      if (surface === 'login') {
        await context.route('**/api/auth/providers', (route) => route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ data: [{ autoRedirect: false, enabled: true,
            label: 'Local account', providerId: 'local', type: 'local-bootstrap' }] }),
        }))
      }
      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(error.message))
      await page.goto(`${ADMIN_URL}/e2e/form-validation-settings/index.html?surface=${surface}`)

      if (surface === 'login') {
        const email = page.locator('#local-login-email')
        const password = page.locator('#local-login-password')
        const submit = page.getByRole('button', { name: 'Sign in', exact: true })
        await email.fill('')
        await password.fill('')
        await submit.click()
        await expectError(page, 'Required')
        await assertLinkedError(email)
        await assertLinkedError(password)
        await capture(page, surface, 'empty', width)
        await email.fill('not-an-email')
        await password.fill('')
        await submit.click()
        await expectError(page, 'Enter a valid email address.')
        await expectError(page, 'Required')
        await assertLinkedError(email)
        await capture(page, surface, 'malformed-email', width)
      } else if (surface === 'bootstrap') {
        const fields = ['#bootstrap-email', '#bootstrap-name', '#bootstrap-password', '#bootstrap-token']
          .map((selector) => page.locator(selector))
        const submit = page.getByRole('button', { name: 'Create owner account', exact: true })
        for (const field of fields) await field.fill('')
        await submit.click()
        await expectError(page, 'Required')
        for (const field of fields) await assertLinkedError(field)
        await capture(page, surface, 'empty', width)
        await fields[0].fill('not-an-email')
        await fields[1].fill('Fixture Owner')
        await fields[2].fill('fixture-password')
        await fields[3].fill('fixture-token')
        await submit.click()
        await expectError(page, 'Enter a valid email address.')
        await assertLinkedError(fields[0])
        await capture(page, surface, 'malformed-email', width)
      } else if (surface === 'automatic') {
        const field = page.getByLabel('Email domain', { exact: true })
        await page.getByRole('button', { name: 'Add a domain', exact: true }).click()
        await expectError(page, 'Enter an email domain.')
        await assertLinkedError(field)
        await noMutation(page)
        await capture(page, surface, 'domain-required', width)
      } else if (surface === 'secrets') {
        const key = page.getByLabel('Secret key', { exact: true })
        const value = page.getByLabel('Value', { exact: true })
        await page.getByRole('button', { name: 'Add a key', exact: true }).click()
        await expectError(page, 'Enter a key name.')
        await expectError(page, 'Enter a value.')
        await assertLinkedError(key)
        await assertLinkedError(value)
        await noMutation(page)
        await capture(page, surface, 'empty', width)
        await key.fill('invalid-key')
        await value.fill('fixture-secret-value')
        await page.getByRole('button', { name: 'Add a key', exact: true }).click()
        await expectError(page, 'Use uppercase letters, numbers and underscores, starting with a letter.')
        await assertLinkedError(key)
        await capture(page, surface, 'invalid-key', width)
      } else if (surface === 'telephone') {
        const field = page.getByLabel('Number', { exact: true })
        const save = page.getByRole('button', { name: 'Save number', exact: true })
        await save.click()
        await expectError(page, 'Enter a telephone number.')
        await assertLinkedError(field)
        await capture(page, surface, 'number-required', width)
        await field.fill('12345')
        await save.click()
        await expectError(page, 'Enter a valid international number with its country code.')
        await assertLinkedError(field)
        await noMutation(page)
        await capture(page, surface, 'number-invalid', width)
      } else if (surface === 'apns') {
        await page.getByRole('button', { name: 'Save', exact: true }).click()
        for (const message of ['Choose a credential file.', 'Enter a team ID.', 'Enter a bundle ID.']) {
          await expectError(page, message)
        }
        await assertLinkedError(page.locator('input[type=file]'))
        await assertLinkedError(page.getByLabel('Team ID', { exact: true }))
        await assertLinkedError(page.getByLabel('Bundle ID (topic)', { exact: true }))
        await noMutation(page)
        await capture(page, surface, 'required-fields', width)
      } else if (surface === 'fcm') {
        await page.getByRole('button', { name: 'Save', exact: true }).click()
        await expectError(page, 'Choose a credential file.')
        await assertLinkedError(page.locator('input[type=file]'))
        await noMutation(page)
        await capture(page, surface, 'file-required', width)
      } else if (surface === 'status-create') {
        await page.getByRole('button', { name: 'Add status', exact: true }).click()
        await expectError(page.getByRole('dialog'), 'Enter a status name.')
        await assertLinkedError(page.getByRole('dialog').getByLabel('Label', { exact: true }))
        await noMutation(page)
        await capture(page, surface, 'label-required', width)
      } else if (surface === 'status-schedule') {
        await page.getByRole('button', { name: 'Add schedule', exact: true }).click()
        const days = page.locator('#status-schedule-days')
        for (const button of await days.getByRole('button').all()) {
          if (await button.getAttribute('aria-pressed') === 'true') await button.click()
        }
        await page.getByRole('button', { name: 'Add schedule', exact: true }).last().click()
        await expectError(page, 'Choose at least one day.')
        await assertLinkedError(days)
        await noMutation(page)
        await capture(page, surface, 'days-required', width)
        await page.locator('#status-schedule-type').selectOption('date_range')
        await page.getByRole('button', { name: 'Add schedule', exact: true }).last().click()
        await expectError(page, 'Enter this date.')
        await assertLinkedError(page.getByLabel('Starts', { exact: true }))
        await assertLinkedError(page.getByLabel('Ends', { exact: true }))
        await capture(page, surface, 'date-range-required', width)
      }
      assert.deepEqual(pageErrors, [])
      await context.close()
    }
  }
  console.log(`Form validation screenshots captured in ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
