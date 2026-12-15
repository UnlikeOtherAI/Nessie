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

export const checkAttention = async (browser, output) => {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    try {
      await checkBell(page, output, width)
      await checkSetting(page, output, width)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
}
