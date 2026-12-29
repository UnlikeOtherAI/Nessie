import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

/**
 * What a coding session's owner is told outside Dev: one bell row per reason
 * a session rings them, each opening that session, and the push switch that
 * silences it. Pictures at 1280 and 390 px; the fixture is `./attention.tsx`.
 */

const STUDIO = '11111111-0000-4000-8000-000000000001'
const TENDER = 'cccc0003-0000-4000-8000-000000000003'

const ROWS = [
  'Needs your approval: Rename the board column menu on Studio Mac',
  'Has a question: Tender ingest retry budget on Studio Mac',
  'Asks for a secret: Look at the flaky presence test on Studio Mac',
  'Finished its turn: Rename the board column menu on Studio Mac',
  'Failed: Upgrade the Prisma client on Maxis',
  'Closed: Email signature merge fields on Studio Mac',
]

const checkBell = async (page, output, width) => {
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?bell=1`, { timeout: 90_000 })
  const bell = page.getByRole('button', { name: 'Alerts, 3 unread', exact: true })
  await bell.click({ timeout: 60_000 })
  const menu = page.getByRole('menu', { name: 'Alerts' })
  for (const text of ROWS) await menu.getByText(text, { exact: true }).waitFor({ timeout: 30_000 })
  await page.waitForTimeout(250)
  await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `bell-sessions-${width}.png`) })
  await menu.getByText(ROWS[1], { exact: true }).click()
  await page.locator(`main[data-fixture-path="/dev/${STUDIO}/${TENDER}"]`).waitFor({ timeout: 30_000 })
  await page.locator('main').getByText('Tender ingest retry budget', { exact: false }).first().waitFor()
  assert.deepEqual(await page.evaluate(() => window.devFixture.attention.read), [{ ids: ['aaaa0002-0000-4000-8000-000000000002'] }],
    'opening an unread row marks it read')
}

const checkSetting = async (page, output, width) => {
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?page=notifications`, { timeout: 90_000 })
  const toggle = page.getByRole('switch', { name: 'Toggle Coding sessions notifications', exact: true })
  await toggle.waitFor({ timeout: 60_000 })
  await page.getByText('A coding session on your own computer waits for your answer', { exact: false }).waitFor()
  assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'absent means on')
  await toggle.scrollIntoViewIfNeeded()
  await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `settings-coding-sessions-${width}.png`) })
  await toggle.click()
  await page.waitForFunction(() => window.devFixture.attention.preferences.length === 1)
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.click()
  await page.waitForFunction(() => window.devFixture.attention.preferences.length === 2)
  assert.deepEqual(await page.evaluate(() => window.devFixture.attention.preferences),
    [{ pushCodingSessions: false }, { pushCodingSessions: true }], 'each press saves its own key, at once')
}

export const checkNotificationRefresh = async (page, origin = ADMIN_URL) => {
  await page.goto(`${origin}/e2e/dev/index.html?page=notifications&loading=preference`, { timeout: 90_000 })
  const start = page.locator('#notification-quiet-start')
  const end = page.locator('#notification-quiet-end')
  const schedule = (end) => ({ pushQuietHours: { start: '19:45', end, timezone: 'Europe/Berlin' } })
  const writes = () => page.evaluate(() => window.devFixture.attention.preferences)
  await start.focus()
  await start.fill('19:45')
  await page.waitForFunction(() => window.devFixture.attention.preferences.length === 1)
  assert.equal(await start.inputValue(), '19:45', 'the writing form shows the pending time')
  await page.evaluate(() => window.devFixture.attention.showProfile())
  await page.getByTestId('profile-notifications').waitFor()
  assert.equal(await start.inputValue(), '19:00', 'Profile opens before the session receives the change')
  await page.evaluate(() => window.releaseDevReads())
  await page.waitForFunction(() => document.querySelector('#notification-quiet-start')?.value === '19:45')
  assert.deepEqual(await writes(), [schedule('06:00')], 'Profile accepts the saved time without a second write')

  await page.evaluate(() => { window.devFixture.attention.refuseNext = true })
  await end.focus()
  await end.fill('06:30')
  const error = page.locator('#notification-preferences-form').getByRole('alert')
  await error.waitFor()
  assert.equal(await start.inputValue(), '19:45')
  assert.equal(await end.inputValue(), '06:00', 'refusal restores the latest confirmed schedule')
  await end.fill('06:15')
  await error.waitFor({ state: 'hidden' })
  assert.equal(await end.inputValue(), '06:15')
  assert.deepEqual(await writes(), [schedule('06:00'), schedule('06:30'), schedule('06:15')])
}

export const checkQuietHours = async (page, origin = ADMIN_URL) => {
  await page.goto(`${origin}/e2e/dev/index.html?page=notifications`, { timeout: 90_000 })
  const toggle = page.getByRole('switch', { name: 'Toggle quiet hours', exact: true })
  const start = page.locator('#notification-quiet-start')
  const end = page.locator('#notification-quiet-end')
  const zone = page.locator('#notification-quiet-timezone')
  const saved = async (count) => {
    await page.waitForFunction(n => window.devFixture.attention.preferences.length >= n, count)
    return page.evaluate(() => window.devFixture.attention.preferences)
  }
  await toggle.click()
  const timezone = await zone.inputValue()
  const schedule = (start, end, zone = timezone) => ({ pushQuietHours: { start, end, timezone: zone } })
  const initial = schedule('22:00', '07:00')
  assert.deepEqual(await saved(1), [initial])
  // Time controls can accept a direct fill without taking focus. Move focus
  // explicitly so the checks exercise the same blur as leaving the field.
  await start.focus()
  await start.fill('21:45')
  const changed = schedule('21:45', '07:00')
  assert.deepEqual(await saved(2), [initial, changed])
  await start.fill('')
  assert.equal(await start.inputValue(), '')
  await end.focus()
  assert.equal(await start.inputValue(), '21:45', 'leaving an incomplete time restores the latest complete time')
  await end.fill('')
  await toggle.click()
  assert.equal(await end.isDisabled(), true)
  const disabled = { pushQuietHours: null }
  assert.deepEqual(await saved(3), [initial, changed, disabled])
  await toggle.click()
  assert.equal(await end.inputValue(), '07:00')
  assert.deepEqual(await saved(4), [initial, changed, disabled, changed], 'switching back on saves both times')
  await start.focus()
  await start.fill('')
  const anotherZone = timezone === 'Europe/London' ? 'Europe/Berlin' : 'Europe/London'
  await zone.focus()
  await zone.selectOption(anotherZone)
  assert.deepEqual(await saved(5), [initial, changed, disabled, changed, schedule('21:45', '07:00', anotherZone)])
}

export const checkAttention = async (browser, output) => {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    try {
      await checkBell(page, output, width)
      await checkSetting(page, output, width)
      await checkNotificationRefresh(page)
      await checkQuietHours(page)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
}
