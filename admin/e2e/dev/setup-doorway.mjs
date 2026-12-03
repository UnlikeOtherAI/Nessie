import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'

/**
 * Dev for a reader with nothing connected (docs/standards/setup-flows.md):
 * the dashboard and Failing CI each show one doorway that names the place the
 * thing is set up in, drawn in the page's own type, and the menu holds no
 * session sections. Pictures at 1280 and 390 px.
 *
 * `SETUP_DOORWAY_BASELINE=1` only photographs, for the revision before the
 * doorway existed.
 */
const output = process.env.SETUP_DOORWAY_EVIDENCE_DIR ?? join(homedir(), '.nessie/testing/setup-doorway')
const baseline = process.env.SETUP_DOORWAY_BASELINE === '1'
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const errors = []
const fixture = (query) => `${ADMIN_URL}/e2e/dev/index.html?dashboard=full&state=first&${query}`
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      isMobile: width === 390, hasTouch: width === 390 })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    const capture = (name) => page.screenshot({ path: join(output, `${name}-${width}.png`), animations: 'disabled' })
    const main = page.locator('main')
    const menu = page.getByRole('navigation', { name: 'Dev' })

    // The phone's root is the menu; the dashboard is one tap in.
    await page.goto(fixture(''), { timeout: 120_000 })
    await menu.getByText('No computer is connected yet.').waitFor({ timeout: 120_000 })
    if (!baseline) {
      assert.equal(await menu.getByRole('button', { name: 'Working', exact: true }).count(), 0,
        'no session sections without a computer')
      assert.equal(await menu.getByTestId('dev-dashboard').count(), 1)
      assert.equal(await menu.getByTestId('dev-failing-ci').count(), 1)
    }
    if (width === 390) {
      await capture('menu')
      await menu.getByTestId('dev-dashboard').click()
    }
    if (baseline) {
      await main.getByRole('button', { name: 'Connect a computer', exact: true }).waitFor()
      await capture('dashboard')
    } else {
      const doorway = main.getByTestId('dev-setup-doorway')
      await doorway.getByRole('heading', { name: 'Connect a computer to use Dev', exact: true }).waitFor()
      const fonts = await doorway.evaluate((node) => ({
        body: getComputedStyle(document.body).fontFamily,
        button: getComputedStyle(node.querySelector('button')).fontFamily,
        heading: getComputedStyle(node.querySelector('h2')).fontFamily,
        text: getComputedStyle(node.querySelector('h2').parentElement.nextElementSibling).fontFamily,
      }))
      assert.equal(fonts.heading, fonts.body, 'the doorway is drawn in the page type, not the monitor’s')
      assert.equal(fonts.text, fonts.body)
      assert(!/mono/i.test(fonts.button), 'the doorway button is not monospace')
      assert.equal(await main.getByTestId('computers-dashboard').count(), 0, 'no empty monitor behind the doorway')
      assert.equal(await doorway.getByRole('button').count(), 1, 'one way forward')
      const guide = doorway.getByRole('link', { name: 'How Nessie Computer works' })
      assert.equal(await guide.getAttribute('href'), 'https://nessie.works/docs/executors')
      assert.equal(await guide.getAttribute('target'), '_blank')
      const box = await doorway.boundingBox()
      const frame = await main.boundingBox()
      assert(Math.abs((box.x + box.width / 2) - (frame.x + frame.width / 2)) < 2, 'the doorway is centred')
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow')
      await capture('dashboard')
      await doorway.getByRole('button', { name: 'Set up in Admin › Computers', exact: true }).click()
      await page.locator('main[data-fixture-path="/admin/computers"]').waitFor()
      assert.equal(await main.getAttribute('data-fixture-search'), '', 'the doorway opens the home, not a second flow')
    }

    await page.goto(fixture('page=ci&ci=disconnected'), { timeout: 120_000 })
    const ci = main.getByTestId('github-ci-connect')
    await ci.waitFor()
    if (!baseline) {
      await ci.getByRole('button', { name: 'Set up in Admin › Apps and connections', exact: true }).waitFor()
      assert.equal(await ci.getByRole('button').count(), 1)
    }
    await capture('failing-ci')
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(`Setup doorway pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
