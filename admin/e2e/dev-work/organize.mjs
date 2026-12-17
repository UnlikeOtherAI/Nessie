import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const url = (theme, scenario) => `${ADMIN_URL}/e2e/dev-work/index.html?path=/dev/work?source=t3&theme=${theme}&organize=${scenario}`
const admin = await startAdmin({ env: { NESSIE_DEV_WORK_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  for (const width of [1440, 390]) for (const theme of ['daylight', 'midnight']) {
    const session = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB',
      viewport: { width, height: 900 } })
    try {
      const page = await session.newPage()
      const main = page.locator('main')
      await page.goto(url(theme, 'live'), { timeout: 120_000 })
      await main.getByRole('button', { name: 'Checkout rewrite', exact: false }).waitFor({ timeout: 90_000 })
      await main.getByText('Review checkout', { exact: true }).waitFor()
      await main.getByText('Update cart', { exact: true }).waitFor()
      await main.getByRole('button', { name: 'Actions for Check webhook logs' }).click()
      await page.getByRole('menuitem', { name: 'Group' }).click()
      await page.getByRole('menuitemradio', { name: 'Checkout rewrite' }).waitFor()
      await page.keyboard.press('Escape')
      await main.getByRole('button', { name: 'Actions for Check webhook logs' }).click()
      await page.getByRole('menuitem', { name: 'Snooze' }).click()
      await page.getByRole('menuitem', { name: 'In 3 hours' }).waitFor()
      await page.keyboard.press('Escape')
      await main.getByRole('button', { name: 'Actions for Check webhook logs' }).click()
      await page.getByRole('menuitem', { name: 'Archive' }).click()
      await main.getByText('Saving…').waitFor()
      await main.getByText('Check webhook logs', { exact: true }).waitFor({ state: 'hidden' })
      await main.getByRole('button', { name: /Archived/ }).click()
      await main.getByRole('button', { name: 'Actions for Check webhook logs' }).click()
      await page.getByRole('menuitem', { name: 'Restore' }).click()
      await main.getByRole('button', { name: /No group/ }).waitFor()
      await page.goto(url(theme, 'unsupported'), { timeout: 120_000 })
      await main.getByRole('button', { name: 'Actions for Check webhook logs' }).click()
      assert.equal(await page.getByRole('menuitem', { name: /Group/ }).getAttribute('aria-disabled'), 'true')
      await page.getByText('Update T3 Code on Studio Mac').waitFor()
    } finally { await session.close() }
  }
  console.log('T3 organization menu, grouping, pending, archive, restore and unsupported groups passed at 1440 and 390 px, in daylight and midnight.')
} finally {
  await browser.close()
  await stopProcess(admin)
}
