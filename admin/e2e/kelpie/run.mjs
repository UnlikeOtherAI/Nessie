import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = resolve(process.env.KELPIE_EVIDENCE_DIR || resolve(REPO_ROOT, '..', '.artifacts', 'kelpie'))
await mkdir(screenshots, { recursive: true })
const server = await startAdmin({ env: { NESSIE_KELPIE_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/kelpie/index.html`)
    await page.locator('[data-ready="true"]').waitFor()
    await page.getByText('Local AI ready').waitFor()
    assert.equal(await page.getByText('Paused', { exact: false }).count(), 1)
    await page.screenshot({ path: resolve(screenshots, `home-${width}.png`), fullPage: true })
    await page.getByTestId('fixture-picker').click()
    const picker = page.getByRole('dialog')
    await picker.waitFor()
    assert.equal(await picker.getByRole('link', { name: 'Manage your browsers', exact: true }).getAttribute('href'),
      '/settings/accounts?tab=browsers')
    assert.equal(await picker.getByRole('button', { name: 'Use Travel phone', exact: true }).isDisabled(), true)
    assert.equal(await picker.getByRole('button', { name: 'Use Home Windows PC', exact: true }).isDisabled(), true)
    const useMac = picker.getByRole('button', { name: 'Use Studio Mac', exact: true })
    // Measure the hit target once the dialog has finished opening.
    await useMac.click({ trial: true })
    assert.ok((await useMac.boundingBox()).height >= 44)
    await page.screenshot({ path: resolve(screenshots, `picker-${width}.png`), fullPage: true })
    await picker.getByRole('button', { name: 'Use Studio Mac', exact: true }).click()
    await picker.waitFor({ state: 'hidden' })
    assert.equal(await page.getByTestId('selection').textContent(), 'Selected browser: Studio Mac')
    await page.getByRole('button', { name: 'Stop Extract with local AI', exact: true }).click()
    await page.getByRole('button', { name: 'Stop Extract with local AI', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Stop Extract with local AI', exact: true }).isDisabled(), true)
    await page.getByRole('button', { name: 'Allow Old Linux laptop to connect', exact: true }).click()
    await page.getByRole('button', { name: 'Disconnect Old Linux laptop', exact: true }).waitFor()
    const composer = page.getByTestId('actual-composer')
    await composer.getByRole('button', { name: 'Choose a browser', exact: true }).click()
    await page.getByRole('dialog').getByText('Available to open', { exact: false }).waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Use Study desktop', exact: true }).click()
    await composer.getByRole('button', { name: 'Selected browser: Study desktop', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await composer.getByRole('button', { name: 'Send message', exact: true }).click()
    const sent = JSON.parse(await page.getByTestId('sent-context').textContent())
    assert.equal(sent.content, 'Read this page in my browser, please.')
    assert.equal(sent.kelpieDeviceId, 'aaaaaaaa-0000-4000-8000-000000000005')
    await composer.screenshot({ path: resolve(screenshots, `composer-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
    await composer.getByRole('button', { name: 'Selected browser: Study desktop', exact: true }).click()
    await page.getByRole('dialog').getByRole('link', { name: 'Manage your browsers', exact: true }).click()
    await page.waitForURL('**/settings/accounts?tab=browsers')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    for (const state of ['empty', 'loading', 'error', 'devices-error', 'jobs-error', 'action-error']) {
      await page.goto(`${ADMIN_URL}/e2e/kelpie/index.html?state=${state}`)
      await page.locator('[data-ready="true"]').waitFor()
      if (state === 'empty') await page.getByText('Sign in to Nessie on a Mac or Windows PC', { exact: false }).waitFor()
      if (['error', 'devices-error', 'jobs-error'].includes(state)) {
        const home = page.getByRole('region', { name: 'Your browsers', exact: true })
        const retry = home.getByRole('button', { name: 'Retry', exact: true })
        const noDevices = home.getByText('Sign in to Nessie on a Mac or Windows PC', { exact: false })
        const noJobs = home.getByText('No recent browser activity in this team.')
        const device = home.getByRole('button', { name: 'Disconnect Studio Mac', exact: true })
        const stop = home.getByRole('button', { name: 'Stop Extract with local AI', exact: true })
        await home.getByText(state === 'jobs-error' ? 'Could not load your browser activity. Try again.'
          : 'Could not load your browsers. Try again.').waitFor()
        await retry.waitFor()
        assert.equal(await noDevices.count(), 0)
        assert.equal(await noJobs.count(), 0)
        if (state === 'devices-error') await stop.waitFor()
        if (state === 'jobs-error') await device.waitFor()
        await page.screenshot({ path: resolve(screenshots, `${state}-before-retry-${width}.png`), fullPage: true })
        await retry.click()
        await retry.waitFor({ state: 'detached' })
        await (state === 'error' ? noDevices : device).waitFor()
        await (state === 'error' ? noJobs : stop).waitFor()
        assert.equal(await page.locator('html').getAttribute('data-devices'), state === 'jobs-error' ? '1' : '2')
        assert.equal(await page.locator('html').getAttribute('data-jobs'), state === 'devices-error' ? '1' : '2')
        if (state === 'error') {
          await composer.getByRole('button', { name: 'Choose a browser', exact: true }).click()
          await picker.getByRole('button', { name: 'Retry', exact: true }).waitFor()
          await picker.getByRole('button', { name: 'Stop Extract with local AI', exact: true }).waitFor()
          assert.equal(await picker.getByText('Sign in to Nessie on a Mac', { exact: false }).count(), 0)
          await picker.getByRole('button', { name: 'Retry', exact: true }).click()
          await picker.getByRole('button', { name: 'Use Studio Mac', exact: true }).waitFor()
          // Retry unmounts. The dialog reclaims lost focus on the next frame.
          // Escape must work without manually focusing the replacement button.
          await picker.and(page.locator(':focus-within')).waitFor({ timeout: 5_000 })
          await page.keyboard.press('Escape')
          await picker.waitFor({ state: 'hidden' })
        }
      }
      if (state === 'action-error') {
        await page.getByText('Could not stop this browser job. Try again.', { exact: true }).waitFor()
        await page.getByTestId('fixture-picker').click()
        await page.getByRole('dialog').getByText('Could not stop this browser job. Try again.').waitFor()
      }
      await page.screenshot({ path: resolve(screenshots, `${state}-${width}.png`), fullPage: true })
    }
    // A failing device read must leave Retry in place while healthy activity still refreshes.
    await page.goto(`${ADMIN_URL}/e2e/kelpie/index.html?state=devices-error&foreground=1`)
    const home = page.getByRole('region', { name: 'Your browsers', exact: true })
    const retry = home.getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    await retry.focus()
    await page.waitForFunction(() => Number(document.documentElement.dataset.jobs) >= 2)
    assert.equal(await page.locator('html').getAttribute('data-devices'), '1')
    assert.equal(await retry.evaluate(button => button === document.activeElement), true)
    await retry.click()
    await home.getByRole('button', { name: 'Disconnect Studio Mac', exact: true }).waitFor()
    await page.waitForFunction(() => Number(document.documentElement.dataset.devices) >= 3)
    assert.equal(await retry.count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Kelpie home, selection, readiness, stop and empty/error/loading journeys passed at1280/390.')
} finally {
  await browser.close()
  await stopProcess(server)
}
