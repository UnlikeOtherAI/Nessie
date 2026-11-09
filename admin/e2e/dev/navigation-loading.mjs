import assert from 'node:assert/strict'
import { join } from 'node:path'

/** Drive the actual menu and hold its HTTP reads, rather than timing a fast mock. */
export const checkMonitorNavigationLoading = async ({ browser, url, output, baseline = false }) => {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await page.clock.setFixedTime(new Date('2026-11-09T12:00:00Z'))
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    for (const surface of ['dashboard', 'computer', 'ci']) {
      const query = 'dashboard=full&page=' + surface
      await page.goto(url + '/e2e/dev/index.html?' + query, { timeout: 120_000 })
      const main = page.locator('main')
      await main.getByRole('heading', { level: 1 }).waitFor()
      await page.waitForFunction(() => document.querySelector('.ci-pull-link, [data-testid="dashboard-account"]'))
      if (!baseline) assert.equal(await main.getByRole('button', { name: /Back/ }).count(), width === 390 ? 1 : 0,
        surface + ' only needs Back when the menu is hidden')
      await page.screenshot({ path: join(output, surface + '-ready-' + width + '.png'),
        animations: 'disabled', fullPage: true })
      const layouts = surface === 'ci' ? ['1a'] : ['1a', '1b', '1c']
      for (const loading of ['inventory', 'monitor']) for (const layout of layouts) {
        await page.goto(url + '/e2e/dev/index.html?' + query + '&loading=' + loading + '&layout=' + layout,
          { timeout: 120_000 })
        await main.getByRole('heading', { level: 1 }).waitFor()
        if (!baseline) {
          const skeleton = surface === 'ci' ? main.locator('tbody [aria-hidden="true"]').first()
            : main.locator('[data-skeleton]').first()
          await skeleton.waitFor()
          assert(await main.locator('.animate-pulse').count() > 0, 'Uses shared skeleton animation')
          const pulse = main.locator('.animate-pulse').first()
          assert.notEqual(await pulse.evaluate(node => getComputedStyle(node).animationName), 'none')
          await page.emulateMedia({ reducedMotion: 'reduce' })
          assert(await pulse.evaluate(node => parseFloat(getComputedStyle(node).animationDuration)) < 0.01)
          await page.emulateMedia({ reducedMotion: 'no-preference' })
          assert(!await main.innerText().then(text => /Connect a computer|No failing checks|No processes/.test(text)),
            'Pending reads never claim that there are no computers, failures or processes')
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        } else await page.waitForTimeout(500)
        await page.screenshot({ path: join(output, surface + '-' + loading + '-' + layout + '-' + width + '.png'),
          animations: 'disabled', fullPage: true })
        await page.evaluate(() => window.releaseDevReads())
        await page.waitForFunction(() => document.querySelector('.ci-pull-link, [data-testid="dashboard-account"]'))
        if (!baseline) assert.equal(await main.locator('[data-skeleton]').count(), 0,
          'Real readings replace the skeleton')
      }
      if (!baseline) {
        await page.evaluate(() => { window.devFixture.monitorError = 403 })
        await main.getByRole('alert').first().waitFor({ timeout: 10_000 })
        assert.equal(await main.locator('.animate-pulse').count(), 0, 'Failures leave loading and offer recovery')
        await page.evaluate(() => { window.devFixture.monitorError = 0 })
        await main.getByRole('button', { name: 'Try again', exact: true }).first().click()
        await page.waitForFunction(() => document.querySelector('.ci-pull-link, [data-testid="dashboard-account"]'))
      }
      if (width === 390 && !baseline) {
        await main.getByRole('button', { name: /Back/ }).click()
        await page.getByTestId('dev-dashboard').waitFor({ state: 'visible' })
      }
    }
    await page.goto(url + '/e2e/dev/index.html?dashboard=full', { timeout: 120_000 })
    await page.getByTestId('dev-dashboard').click()
    await page.getByTestId('dashboard-account').first().waitFor()
    if (!baseline) assert.equal(await page.locator('main').getAttribute('data-fixture-path'),
      width === 390 ? '/dev/dashboard' : '/dev', 'Dashboard reuses the wide-layout home')
    if (width === 1280 && !baseline) {
      await page.getByTestId('dev-failing-ci').click()
      await page.locator('.ci-pull-link').waitFor()
      await page.getByTestId('dev-computer-11111111-0000-4000-8000-000000000002').click()
      await page.getByRole('heading', { name: 'Top processes', exact: true }).waitFor()
      assert.equal(await page.locator('main').getByRole('button', { name: /Back/ }).count(), 0)
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
}
