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
    assert.equal(first.message, 'Oprav prosím návrat zpět.')
    assert.equal(first.kind, 'managed')
    await page.reload()
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    // The Dev fixture's accepted receipt carries input_queued. That confirms
    // queueing only. It cannot establish that the coding agent read the message.
    const notice = page.getByTestId('dev-delivery')
    await notice.filter({ hasText: 'Studio Mac queued the message.' }).waitFor()
    assert.equal(await notice.getByText(first.message, { exact: true }).count(), 1)
    assert.equal(await message.inputValue(), '')
    assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
    const attempts = await page.evaluate(() => JSON.parse(sessionStorage.getItem('detail-fixture-calls')))
    assert.equal(attempts.length, 2)
    assert.deepEqual(attempts[1], first, 'reload retries the exact native action')
    assert.ok(await page.evaluate(id => JSON.parse(sessionStorage.getItem('detail-read-calls'))
      .some(path => path.endsWith(`/actions/${id}`)), first.id), 'checks the receipt for the original action')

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
    const unknown = await page.evaluate(() => JSON.parse(sessionStorage.getItem('detail-fixture-calls')))
    assert.equal(unknown.at(-1).message, 'Check the unknown outcome')
    await page.reload()
    await page.getByRole('button', { name: 'Check delivery', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true)
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('detail-fixture-calls'))), unknown,
      'reloading an unknown outcome checks the receipt without resending')
    await page.screenshot({ path: resolve(output, `native-unknown-${width}.png`), fullPage: true })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/index.html?page=watch&conversation=readonly`)
    await page.getByText('Read only. Only the person', { exact: false }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
    assert.equal(await page.getByLabel('Message', { exact: true }).count(), 0)
    await page.locator('main').getByRole('button', { name: /Back/ }).first().click()
    await page.locator('main[data-fixture-path="/dev"]').waitFor({ state: 'attached' })
    for (const mode of ['unavailable', 'offline', 'denied', 'mismatch', 'connectDenied']) {
      await page.evaluate(() => sessionStorage.removeItem('detail-read-calls'))
      await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/index.html?page=watch&detailSource=t3&t3=${mode}`)
      if (mode === 'unavailable' || mode === 'offline') {
        await page.getByText(mode === 'offline' ? 'This computer is offline. Retry when it reconnects.'
          : 'This T3 session cannot be read through this connection yet.', { exact: true }).waitFor()
      } else {
        await page.getByText('This session is unavailable or you no longer have permission to view it.',
          { exact: true }).waitFor()
      }
      assert.equal(await page.getByLabel('Message', { exact: true }).count(), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      const calls = await page.evaluate(() => JSON.parse(sessionStorage.getItem('detail-read-calls') ?? '[]'))
      assert.ok(calls.some(path => path.endsWith('/detail?sourceHint=t3')))
      assert.equal(calls.some(path => path.includes('/view') || path.includes('/actions')), false)
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('detail-read-calls') ?? '[]')
        .filter(path => path.endsWith('/detail?sourceHint=t3')).length >= 2)
      await page.getByRole('button', { name: 'Retry', exact: true }).waitFor()
      await page.screenshot({ path: resolve(output, `t3-${mode}-${width}.png`), fullPage: true })
      await page.locator('main').getByRole('button', { name: /Back/ }).first().click()
      await page.locator('main[data-fixture-path="/dev"]').waitFor({ state: 'attached' })
    }
    await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/index.html?page=watch&detailSource=unknown`)
    await page.getByText('This session is unavailable or you no longer have permission to view it.',
      { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Message', { exact: true }).count(), 0)
    await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/history.html`)
    await page.getByRole('button', { name: 'Load full item', exact: true }).click()
    await page.getByText('Recent output', { exact: true }).waitFor()
    await page.locator('[data-source-item]').first().hover()
    await page.mouse.wheel(0, -10000)
    await page.getByText('This history could not be loaded. Try again.', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `t3-history-failed-${width}.png`), fullPage: true })
    await page.getByRole('button', { name: 'Load earlier activity', exact: true }).click()
    await page.getByText('Earlier inherited output', { exact: true }).waitFor()
    assert.deepEqual(await page.locator('[data-source-item]').evaluateAll(rows => rows.map(row =>
      JSON.parse(row.getAttribute('data-source-item')))),
    [['parent:一/%2F', 'same-item-id'], ['mcp:vlákno/一%2F', 'same-item-id']])
    await page.getByRole('button', { name: 'Apply synthetic original event', exact: true }).click()
    await page.getByText('Live output from original reducer', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Apply synthetic original event', exact: true }).click()
    assert.equal(await page.locator('[data-source-item]').count(), 2, 'replayed item update does not duplicate rows')
    assert.equal(await page.getByText('Earlier inherited output', { exact: true }).count(), 1)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.screenshot({ path: resolve(output, `t3-history-${width}.png`), fullPage: true })
    assert.deepEqual(errors, [])
    await context.close()
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
