import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

async function checkRefresh(page) {
  const machine = '20000000-0000-4000-8000-000000000001'
  for (const path of ['/dev/work?source=t3', '/dev', `/dev/computers/${machine}?view=sessions&source=t3`]) {
    const params = new URLSearchParams({ path, organize: 'live', restore: '1', sessions: 'refresh' })
    await page.goto(ADMIN_URL + '/e2e/dev-work/index.html?' + params)
    await page.locator('[data-session-catalog="sidebar"]').waitFor({ state: 'attached' })
    const inMenu = path === '/dev'
    const executorId = path.includes(machine) ? machine : undefined
    const host = inMenu ? page.getByRole('navigation', { name: 'Dev', exact: true })
      : page.locator('main [data-session-catalog]')
    if (inMenu) {
      const section = host.getByRole('button', { name: /^T3 Sessions/ })
      if (await section.getAttribute('aria-expanded') === 'false') await section.click()
    }
    const session = host.getByText('Check webhook logs', { exact: true })
    const actions = host.getByRole('button', { name: 'Actions for Check webhook logs', exact: true })
    const toggle = host.getByRole('switch', { name: 'Show T3 sessions', exact: true })
    const retry = host.getByRole('button', { name: 'Retry', exact: true })
    const pin = page.getByRole('menuitem', { name: 'Pin', exact: true })
    await session.waitFor()
    if (inMenu) await session.hover()
    await actions.click()
    await pin.waitFor()
    await page.evaluate(id => window.failT3Read(503, id), executorId)
    await retry.waitFor()
    await pin.waitFor({ state: 'detached' })
    assert.equal(await session.isVisible(), true)
    assert.equal(await actions.count(), 0)
    if (executorId) assert.equal(await toggle.isDisabled(), true)
    assert.equal(await page.evaluate(() => window.t3Refresh.attempts), 1)
    await retry.click()
    await actions.waitFor({ state: 'attached' })
    assert.equal(await pin.count(), 0, 'Retry does not reopen an earlier menu')
    if (executorId) assert.equal(await toggle.isEnabled(), true)
    assert.equal(await page.evaluate(() => window.t3Refresh.attempts), 2)

    // A loss of access must discard the saved titles as well.
    await page.evaluate(id => window.failT3Read(403, id), executorId)
    await retry.waitFor()
    await session.waitFor({ state: 'detached' })
    assert.equal(await actions.count(), 0)
    assert.equal(await toggle.count(), 0)
    await retry.click()
    await session.waitFor()
    assert.equal(await page.evaluate(() => window.t3Refresh.attempts), 2)
    assert.equal(await page.evaluate(() => window.t3Refresh.writes), 0)
  }
}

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
    await checkRefresh(page)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Dev restored the session before the response and enabled actions after reconnect at', width)
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
