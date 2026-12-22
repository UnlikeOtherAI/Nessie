import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const admin = await startAdmin({ env: { NESSIE_DEV_WORK_E2E_FIXTURE: '1' } })
let browser
try {
  browser = await launchBrowser()
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ locale: 'en-GB', viewport: { width, height: 900 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const params = new URLSearchParams({ path: '/dev/work?source=t3', organize: 'live', restore: '1' })
    await page.goto(ADMIN_URL + '/e2e/dev-work/index.html?' + params, { timeout: 120_000 })
    const main = page.locator('main')
    const session = main.getByText('Check webhook logs', { exact: true }).first()
    const controls = main.getByRole('button', { name: 'Actions for Check webhook logs' })
    await controls.waitFor({ timeout: 90_000 })
    await page.evaluate(() => sessionStorage.setItem('hold-dev', '1'))
    await page.reload()
    await session.waitFor({ timeout: 10_000 })
    assert.equal(await controls.count(), 0, 'saved session grants no write authority')
    await page.evaluate(() => {
      sessionStorage.removeItem('hold-dev')
      window.dispatchEvent(new Event('resume-dev'))
    })
    await controls.waitFor({ timeout: 10_000 })
    // The menu's section comes back from the saved copy too, also while every computer is off.
    params.set('path', '/dev')
    const menu = page.getByRole('navigation', { name: 'Dev', exact: true })
    const section = menu.getByRole('button', { name: /^T3 Sessions/ })
    await page.goto(ADMIN_URL + '/e2e/dev-work/index.html?' + params)
    await section.waitFor({ timeout: 90_000 })
    if (await section.getAttribute('aria-expanded') === 'false') await section.click()
    await menu.getByText('Check webhook logs', { exact: true }).waitFor({ timeout: 10_000 })
    await page.evaluate(() => sessionStorage.setItem('sleep-dev', '1'))
    await page.reload()
    await menu.getByText('Check webhook logs', { exact: true }).waitFor({ timeout: 10_000 })
    await page.waitForTimeout(1_000)
    await menu.getByText('Check webhook logs', { exact: true }).waitFor()
    assert.equal(await menu.getByRole('button', { name: 'Actions for Check webhook logs' }).count(), 0,
      'an offline computer takes no action')
    await page.evaluate(() => sessionStorage.removeItem('sleep-dev'))
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Dev restored the session before the response and enabled actions after reconnect at', width)
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
