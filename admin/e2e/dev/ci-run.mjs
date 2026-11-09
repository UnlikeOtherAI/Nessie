import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'

const baseline = process.env.CI_PAGE_BASELINE === '1'
const output = process.env.CI_PAGE_EVIDENCE_DIR ?? join(homedir(), '.nessie/testing/failing-ci', baseline ? 'before' : 'after')
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const errors = []
const captures = []
const capture = async (page, name) => {
  await page.screenshot({ path: join(output, `${name}.png`), fullPage: true, animations: 'disabled' })
  captures.push(name)
}
try {
  assert((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const width of [1280, 390, 1920]) {
    const page = await browser.newPage({ viewport: { width, height: width === 1920 ? 720 : 900 }, locale: 'en-GB' })
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${ADMIN_URL}/e2e/dev/index.html?dashboard=full&page=dashboard`)
    await page.getByTestId('dashboard-account').first().waitFor()
    if (!baseline) assert.equal(await page.locator('.monitor-ci').count(), 0)
    await capture(page, `fleet-${width}`)
    await page.getByTestId('dashboard-computer-11111111-0000-4000-8000-000000000002').getByRole('button').first().click()
    await page.getByRole('heading', { name: 'Top processes', exact: true }).waitFor()
    if (!baseline) assert.equal(await page.locator('.monitor-ci').count(), 0)
    await capture(page, `computer-${width}`)
    if (!baseline) {
      // On a phone return through the screen's real Back before choosing the menu row.
      if (width === 390) await page.getByRole('button', { name: 'Back to Computers', exact: true }).click()
      await page.getByTestId('dev-failing-ci').click()
      await page.getByTestId('failing-ci-page').waitFor()
      await page.locator('.ci-pull-link').waitFor()
      assert.equal(await page.locator('.ci-pull-link').count(), 1, 'reports deduplicate by PR URL')
      assert.equal(await page.locator('.ci-pull-link').getAttribute('href'), 'https://github.com/UnlikeOtherAI/Nessie/pull/100')
      assert.equal(await page.locator('.monitor-machine').count(), 0)
      assert.equal(await page.getByTestId('dev-failing-ci').getAttribute('aria-current'), 'page')
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await capture(page, `ci-${width}`)
      if (width === 1280) {
        const reads = await page.evaluate(() => window.devFixture.monitorReads)
        await page.evaluate(() => { document.querySelector('main').setAttribute('inert', '') })
        await page.waitForTimeout(5500)
        assert.equal(await page.evaluate(() => window.devFixture.monitorReads), reads, 'Covered CI page stops demand')
        await page.evaluate(() => { document.querySelector('main').removeAttribute('inert') })
        await page.waitForFunction(value => window.devFixture.monitorReads > value, reads, { timeout: 7000 })
      }
      await page.evaluate(() => { window.devFixture.monitorError = 403 })
      await page.waitForFunction(() => !document.querySelector('.ci-pull-link'), null, { timeout: 8000 })
      await capture(page, `ci-denied-${width}`)
      await page.evaluate(() => { window.devFixture.monitorError = 0 })
      await page.getByRole('button', { name: 'Try again', exact: true }).click()
      await page.locator('.ci-pull-link').waitFor()
    }
    await page.close()
  }
  if (!baseline) for (const [state, query, text] of [
    ['empty', 'state=first', 'No computers connected.'],
    ['private', 'accounts=readonly', 'GitHub readings are unavailable.'],
    ['unavailable', 'readings=none', 'GitHub readings are unavailable.'],
    ['clear', 'ci=clear', 'No failing checks reported.'],
    ['signed-out', 'ci=signed_out', 'Sign in to GitHub on the computer'],
    ['truncated', 'ci=truncated', 'Only the newest 30 pull requests were checked.'],
    ['incomplete', 'ci=unavailable', 'Some GitHub readings are unavailable.'],
  ]) for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'en-GB' })
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${ADMIN_URL}/e2e/dev/index.html?dashboard=full&page=ci&${query}`)
    await page.getByTestId('failing-ci-page').waitFor()
    await page.getByText(text, { exact: false }).first().waitFor()
    if (['private', 'empty', 'unavailable', 'clear', 'signed-out'].includes(state)) {
      assert.equal(await page.locator('.ci-pull-link').count(), 0)
    }
    await capture(page, `ci-${state}-${width}`)
    await page.reload()
    await page.getByTestId('failing-ci-page').waitFor()
    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(output, 'manifest.json'), JSON.stringify({ baseline, captures }, null, 2))
  console.log(`Failing CI journeys passed: ${output}`)
} catch (error) {
  console.error(admin.output().slice(-4000))
  throw error
} finally { await browser.close(); await stopProcess(admin) }
