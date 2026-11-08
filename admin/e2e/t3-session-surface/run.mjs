import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// Local, synthetic native-detail regression. This is not a T3 runtime or provider acceptance journey.
const output = resolve(REPO_ROOT, 'e2e/screenshots/t3-session-surface')
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height: 900 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const open = async (query = '') => {
      await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/index.html?page=watch&conversation=managed&${query}`)
      await page.getByLabel('Message', { exact: true }).waitFor()
    }
    await open()
    const message = page.getByLabel('Message', { exact: true })
    await message.fill('Oprav prosím návrat zpět.')
    await page.reload()
    await message.waitFor()
    await page.waitForFunction(() => document.querySelector('main textarea')?.value === 'Oprav prosím návrat zpět.')
    assert.equal(await page.locator('main').getByText('US$1.42 so far').count(), 0)
    assert.equal(await page.locator('main').getByText('6 turns', { exact: true }).count(), 0)
    await page.screenshot({ path: resolve(output, `native-draft-${width}.png`), fullPage: true })

    await open('responseLoss=1')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByText('The request could not be confirmed.', { exact: false }).waitFor()
    const first = await page.evaluate(() => JSON.parse(sessionStorage.getItem('detail-fixture-calls'))[0])
    await page.reload()
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.getByText('Studio Mac accepted the request.', { exact: false }).waitFor()
    const attempts = await page.evaluate(() => JSON.parse(sessionStorage.getItem('detail-fixture-calls')))
    assert.equal(attempts.length, 2)
    assert.deepEqual(attempts[1], first, 'reload retries the exact native action')

    await open('working=1')
    await message.fill('Keep this unsent instruction')
    await page.getByRole('button', { name: 'Interrupt', exact: true }).click()
    await page.getByText('Interrupt requested on Studio Mac.', { exact: false }).waitFor()
    assert.equal(await message.inputValue(), 'Keep this unsent instruction')
    await open('offline=1')
    await message.fill('Offline draft survives')
    assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true)
    await page.reload()
    await page.waitForFunction(() => document.querySelector('main textarea')?.value === 'Offline draft survives')
    await page.screenshot({ path: resolve(output, `native-offline-${width}.png`), fullPage: true })
    await open()
    await page.evaluate(() => {
      const original = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (this === window.localStorage) throw new DOMException('Synthetic blocked storage', 'QuotaExceededError')
        return original.call(this, key, value)
      }
    })
    await message.fill('Do not send without a recovery identity')
    const beforeBlocked = await page.evaluate(() => JSON.parse(sessionStorage.getItem('detail-fixture-calls')).length)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByText('The message was not sent because', { exact: false }).waitFor()
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('detail-fixture-calls')).length), beforeBlocked)
    await page.screenshot({ path: resolve(output, `native-storage-failed-${width}.png`), fullPage: true })
    await page.reload()
    await message.waitFor()
    await message.fill('Check the unknown outcome')
    await open('delivery=outcome_unknown')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByRole('button', { name: 'Check delivery', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true)
    await page.reload()
    await page.getByRole('button', { name: 'Check delivery', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true)
    await page.screenshot({ path: resolve(output, `native-unknown-${width}.png`), fullPage: true })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/index.html?page=watch&conversation=readonly`)
    await page.getByText('Read only. Only the person', { exact: false }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
    assert.equal(await page.getByLabel('Message', { exact: true }).count(), 0)
    await page.locator('main').getByRole('button', { name: /Back/ }).first().click()
    await page.locator('main[data-fixture-path="/dev"]').waitFor({ state: 'attached' })
    assert.deepEqual(errors, [])
    await context.close()
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
