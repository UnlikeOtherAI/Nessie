import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkThemeReview } from './theme-review.mjs'

const surfaces = [
  'login', 'bootstrap', 'automatic', 'theme', 'secrets', 'telephone', 'apns', 'fcm',
  'status-create', 'status-list', 'status-visibility', 'status-edit', 'status-schedule', 'team-create',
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
    .filter((call) => !['/api/v1/identity/organization/automatic-membership', '/api/v1/comms/voice/telephone/profile',
      '/api/v1/comms/voice/telephone/calls', '/api/v1/identity/statuses'].includes(call.path))), [])
}

async function checkAccessReview(page) {
  await page.goto(`${ADMIN_URL}/e2e/form-validation-settings/index.html?surface=automatic&review=1`)
  const refresh = (state) => page.evaluate(next => window.formValidationFixture.refreshAccess(next), state)
  const activate = page.getByRole('switch', { name: 'Add people from studio.example.test automatically', exact: true })
  const pause = page.getByRole('switch', { name: 'Add people automatically', exact: true })
  const dialog = page.getByRole('dialog')
  const confirm = dialog.getByRole('button', { name: 'Turn on and add people', exact: true })
  await activate.click()
  await dialog.getByText(/as members of Design\./).waitFor()
  await refresh('progress')
  await confirm.waitFor()
  await refresh('studio')
  await dialog.waitFor({ state: 'hidden' })
  await activate.click()
  await dialog.getByText(/as members of Studio\./).waitFor()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })

  await pause.click()
  await dialog.getByRole('button', { name: 'Pause adding people', exact: true }).waitFor()
  await refresh('paused')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await pause.getAttribute('aria-checked'), 'false')

  await page.getByRole('button', { name: 'Remove domain', exact: true }).click()
  await dialog.getByRole('button', { name: 'Remove domain', exact: true }).waitFor()
  await refresh('refused')
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await activate.waitFor()
  assert.equal(await dialog.count(), 0)
  await noMutation(page)

  await activate.click()
  await dialog.getByText(/as members of Design\./).waitFor()
  await confirm.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.formValidationFixture.calls.filter(call =>
    call.path.includes('/automatic-membership/'))), [{
    path: '/api/v1/identity/organization/automatic-membership/domains/78000000-0000-4000-8000-000000000007',
    body: { status: 'active' },
  }])
}

try {
  for (const surface of surfaces.filter((name) => !selected || selected === name)) {
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      const context = await browser.newContext({
        viewport: { width, height }, hasTouch: width === 390,
        ...(surface === 'automatic' || surface === 'theme' ? { locale: 'en-GB' } : {}),
        ...(surface === 'status-schedule' ? { timezoneId: 'America/Los_Angeles' } : {}),
      })
      if (surface === 'login') {
        await context.route('**/api/auth/providers', (route) => route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ data: [{ autoRedirect: false, enabled: true,
            label: 'Local account', providerId: 'local', type: 'local-bootstrap' }] }),
        }))
      }
      const page = await context.newPage()
      page.setDefaultTimeout(15_000)
      page.on('pageerror', (error) => pageErrors.push(error.message))
      await page.goto(`${ADMIN_URL}/e2e/form-validation-settings/index.html?surface=${surface}`)

      if (surface === 'login') {
        const email = page.locator('form.signin-section input[type="email"]')
        const password = page.locator('form.signin-section input[type="password"]')
        const submit = page.getByRole('button', { name: 'Sign in', exact: true })
        await capture(page, surface, 'initial', width)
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
        const fields = [0, 1, 2, 3].map((index) => page.locator('form input').nth(index))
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
        const field = page.locator('input[placeholder="example.com"]')
        if (!baseline) await page.getByRole('button', { name: 'Add a domain', exact: true }).click()
        await expectError(page, 'Enter an email domain.')
        await assertLinkedError(field)
        await noMutation(page)
        await capture(page, surface, 'domain-required', width)
        if (!baseline) {
          const add = page.getByRole('button', { name: 'Add a domain', exact: true })
          const invalid = 'Enter a full email domain your organisation controls, such as example.com.'
          const error = page.getByText(invalid, { exact: true })
          await field.fill('a'.repeat(256))
          await add.click()
          await error.waitFor()
          await assertLinkedError(field)
          await noMutation(page)
          for (const domain of ['non-domain', 'person@example.test', 'co.uk', 'gmail.com']) {
            await field.fill(domain)
            await error.waitFor({ state: 'hidden' })
            await add.click()
            await error.waitFor()
            await assertLinkedError(field)
            assert.equal(await field.inputValue(), domain)
            assert.equal(await page.getByText('Something went wrong. Try again.', { exact: true }).count(), 0)
            await page.getByText('No domains yet', { exact: true }).waitFor()
          }
          await capture(page, surface, 'domain-rejected', width)
          await field.fill('  Studio.Example.test  ')
          await error.waitFor({ state: 'hidden' })
          await add.click()
          await page.getByText('studio.example.test', { exact: true }).waitFor()
          await page.getByText('Waiting for DNS', { exact: true }).waitFor()
          assert.equal(await field.inputValue(), '')
          const writes = await page.evaluate(() => window.formValidationFixture.calls
            .filter(call => call.path.endsWith('/automatic-membership/domains')).map(call => call.body.domain))
          assert.deepEqual(writes, ['non-domain', 'person@example.test', 'co.uk', 'gmail.com', 'Studio.Example.test'])
          await checkAccessReview(page)
        }
      } else if (surface === 'theme') {
        if (!baseline) await checkThemeReview(page)
      } else if (surface === 'secrets') {
        const key = page.getByRole('dialog').locator('input').nth(0)
        const value = page.getByRole('dialog').locator('input[type="password"]')
        const submit = page.getByRole('button', { name: 'Save secret', exact: true })
        if (!baseline) await submit.click()
        await expectError(page, 'Enter a key name.')
        await expectError(page, 'Enter a value.')
        await assertLinkedError(key)
        await assertLinkedError(value)
        await noMutation(page)
        await capture(page, surface, 'empty', width)
        await key.fill('invalid-key')
        await value.fill('fixture-secret-value')
        if (!baseline) await submit.click()
        await expectError(page, 'Use uppercase letters, numbers and underscores, starting with a letter.')
        await assertLinkedError(key)
        await capture(page, surface, 'invalid-key', width)
      } else if (surface === 'telephone') {
        const field = page.locator('input[type="tel"]')
        const save = page.getByRole('button', { name: 'Save number', exact: true })
        if (!baseline) await save.click()
        await expectError(page, 'Enter a telephone number.')
        await assertLinkedError(field)
        await capture(page, surface, 'number-required', width)
        await field.fill('12345')
        if (!baseline) await save.click()
        await expectError(page, 'Enter a valid international number with its country code.')
        await assertLinkedError(field)
        await noMutation(page)
        await capture(page, surface, 'number-invalid', width)
      } else if (surface === 'apns') {
        if (!baseline) await page.getByRole('button', { name: 'Save', exact: true }).click()
        for (const message of ['Choose a credential file.', 'Enter a team ID.', 'Enter a bundle ID.']) {
          await expectError(page, message)
        }
        await assertLinkedError(page.locator('input[type=file]'))
        await assertLinkedError(page.locator('input[placeholder="TEAM123456"]'))
        await assertLinkedError(page.locator('input[placeholder="com.example.app"]'))
        await noMutation(page)
        await capture(page, surface, 'required-fields', width)
      } else if (surface === 'fcm') {
        if (!baseline) await page.getByRole('button', { name: 'Save', exact: true }).click()
        await expectError(page, 'Choose a credential file.')
        await assertLinkedError(page.locator('input[type=file]'))
        await noMutation(page)
        await capture(page, surface, 'file-required', width)
      } else if (surface === 'status-list') {
        const address = page.url()
        const empty = page.getByText('No statuses yet. Add one to say what you are doing.', { exact: true })
        const preset = page.getByRole('button', { name: 'In a meeting', exact: true })
        const failure = page.getByRole('alert').filter({ hasText: 'Could not load statuses.' })
        const retry = failure.getByRole('button', { name: 'Retry' })
        for (const frame of ['page', 'section']) {
          if (frame === 'section') await page.goto(`${address}&frame=section`)
          await failure.waitFor()
          assert.equal(await empty.count(), 0)
          assert.equal(await preset.count(), 0)
          await capture(page, surface, `${frame}-refused`, width)
          await retry.click()
          await preset.click()
          await failure.waitFor()
          const active = page.getByRole('switch')
          assert.equal(await active.isDisabled(), true)
          assert.equal(await preset.isDisabled(), true)
          await retry.click()
          await page.getByRole('switch', { checked: true }).waitFor()
          assert.equal(await failure.count(), 0)
          assert.equal(await preset.isEnabled(), true)
          assert.deepEqual(await page.evaluate(() => window.formValidationFixture.statusList), {
            reads: 4, writes: ['/api/v1/identity/statuses/78000000-0000-4000-8000-000000000004/activate'], active: true,
          })
        }
        await page.goto(`${address}&list=empty`)
        await empty.waitFor()
        assert.equal(await preset.isEnabled(), true)
        assert.equal(await retry.count(), 0)
      } else if (surface === 'status-visibility') {
        const toggle = page.getByRole('switch', { name: 'Manual activation', exact: true })
        const clear = page.locator('aside').getByRole('button', { name: 'Clear status' })
        const visible = page.getByText('Active now', { exact: true })
        await visible.waitFor()
        await page.locator('aside').getByText('Active', { exact: true }).waitFor()
        assert.equal(await clear.count(), 0)
        assert.equal(await toggle.isChecked(), false)
        await capture(page, surface, 'scheduled', width)
        await toggle.click()
        await clear.waitFor()
        assert.equal(await toggle.isChecked(), true)
        await clear.click()
        await clear.waitFor({ state: 'detached' })
        assert.equal(await toggle.isChecked(), false)
        assert.equal(await visible.isVisible(), true)
        assert.deepEqual(await page.evaluate(() => window.formValidationFixture.statusList.writes), [
          '/api/v1/identity/statuses/78000000-0000-4000-8000-000000000004/activate',
          '/api/v1/identity/statuses/active',
        ])
        await page.goto(`${page.url()}&refresh=refuse`)
        await clear.click()
        await page.getByText('Could not load statuses.').waitFor()
        assert.equal(await clear.count(), 0)
        assert.equal(await toggle.count(), 0)
        assert.equal(await page.locator('aside').getByText('Active', { exact: true }).count(), 0)
        await page.getByRole('button', { name: 'Retry', exact: true }).click()
        await toggle.waitFor()
        assert.equal(await toggle.isChecked(), false)
        assert.equal(await visible.isVisible(), true)
        assert.equal(await clear.count(), 0)
        assert.deepEqual(await page.evaluate(() => window.formValidationFixture.statusList.writes),
          ['/api/v1/identity/statuses/active'])
      } else if (surface === 'status-edit') {
        const address = page.url()
        const name = page.getByRole('textbox', { name: 'Status label', exact: true })
        const duration = page.locator('#status-clear-after')
        const retry = page.getByRole('alert').getByRole('button', { name: 'Retry' })
        const saved = page.getByText('Saved', { exact: true })
        const writes = () => page.evaluate(() => window.formValidationFixture.calls
          .filter(({ path }) => path === '/api/v1/identity/statuses/78000000-0000-4000-8000-000000000004')
          .map(({ body }) => body))
        await name.fill('Writing')
        await name.press('Enter')
        await retry.waitFor()
        assert.equal(await name.inputValue(), 'Focused')
        await capture(page, surface, 'refused', width)
        await retry.click()
        await saved.waitFor()
        await page.getByText('Writing', { exact: true }).first().waitFor()
        assert.equal(await name.inputValue(), 'Writing')
        await name.focus()
        await name.blur()
        assert.deepEqual(await writes(), [{ label: 'Writing' }, { label: 'Writing' }])

        await page.reload()
        await duration.selectOption('30')
        await retry.waitFor()
        assert.equal(await duration.inputValue(), '')
        await retry.click()
        await saved.waitFor()
        assert.equal(await duration.inputValue(), '30')
        assert.deepEqual(await writes(), [{ clearAfterMinutes: 30 }, { clearAfterMinutes: 30 }])

        await page.goto(`${address}&save=hold`)
        await name.fill('Writing')
        await name.press('Enter')
        await page.getByText('Saving…', { exact: true }).waitFor()
        await name.fill('Focused')
        await name.press('Enter')
        await name.blur()
        assert.deepEqual(await writes(), [{ label: 'Writing' }])
        await page.evaluate(() => window.dispatchEvent(new Event('release-status')))
        await saved.waitFor()
        assert.equal(await name.inputValue(), 'Focused')
        assert.deepEqual(await writes(), [{ label: 'Writing' }, { label: 'Focused' }])

        await page.goto(`${address}&remove=partial`)
        const remove = page.getByRole('button', { name: 'Remove plan' })
        await page.getByText('Mo, Tu, We · 09:00–10:00 · UTC', { exact: true }).waitFor()
        await remove.click()
        await page.getByText('Tu, We · 09:00–10:00 · UTC', { exact: true }).waitFor()
        await page.getByRole('alert').waitFor()
        assert.deepEqual(await page.evaluate(() => window.formValidationFixture.removals), [1, 2])
        await remove.click()
        await page.getByText('No schedules yet', { exact: false }).waitFor()
        assert.deepEqual(await page.evaluate(() => window.formValidationFixture.removals), [1, 2, 2, 3])
        assert.equal(await remove.count(), 0)
      } else if (surface === 'status-create') {
        if (!baseline) await page.getByRole('button', { name: 'Add status', exact: true }).click()
        await expectError(page.getByRole('dialog'), 'Enter a status name.')
        await assertLinkedError(page.getByRole('dialog').locator('input[placeholder="e.g. Heads down"]'))
        await noMutation(page)
        await capture(page, surface, 'label-required', width)
      } else if (surface === 'status-schedule') {
        await page.getByRole('button', { name: 'Add schedule', exact: true }).click()
        const days = baseline ? page.locator('[aria-label="Day"]') : page.locator('#status-schedule-days')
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
        await assertLinkedError(page.locator('input[type="datetime-local"]').nth(0))
        await assertLinkedError(page.locator('input[type="datetime-local"]').nth(1))
        await capture(page, surface, 'date-range-required', width)
        if (!baseline) {
          await page.goto(`${ADMIN_URL}/e2e/form-validation-settings/index.html?surface=status-schedule&schedule=partial`)
          const add = page.getByRole('button', { name: 'Add schedule', exact: true })
          await add.click()
          await days.waitFor()
          assert.deepEqual(await days.getByRole('button').allTextContents(), ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'])
          await add.click()
          await page.getByText(/Added 2 of 5 days/).waitFor()
          assert.deepEqual(await days.locator('[aria-pressed=true]').allTextContents(), ['We', 'Th', 'Fr'])
          await capture(page, surface, 'remaining-days', width)
          await add.click()
          await days.waitFor({ state: 'hidden' })
          const attempts = await page.evaluate(() => window.formValidationFixture.calls
            .filter(({ path }) => path === 'schedule').map(({ body }) => body.dayOfWeek))
          assert.deepEqual(attempts, [1, 2, 3, 3, 4, 5], 'retry skips Monday and Tuesday, which were already saved')
        }
      } else if (surface === 'team-create') {
        const name = page.locator('form input').first()
        const submit = page.getByRole('button', { name: 'Create team', exact: true })
        if (!baseline) await submit.click()
        await expectError(page, 'Enter a name.')
        if (!baseline) {
          await assertLinkedError(name)
          assert.equal(await page.locator('form').evaluate((form) => form.noValidate), true)
        }
        await noMutation(page)
        await capture(page, surface, 'name-required', width)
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
