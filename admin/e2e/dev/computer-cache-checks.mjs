import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { computerScreenshot } from './computer-screenshot.mjs'
import { openMachine } from './machines-nav.mjs'

const STUDIO = '11111111-0000-4000-8000-000000000001'
const MAXIS = '11111111-0000-4000-8000-000000000002'
const THINKPAD = '11111111-0000-4000-8000-000000000003'
const NAMES = { [STUDIO]: 'Studio Mac', [THINKPAD]: 'Ondrej’s ThinkPad' }
/** A computer as Machines › Live load lists it, from the inventory read (or its cached copy). */
const row = (page, id) => page.getByTestId(`dashboard-computer-${id}`)
/** A computer's name as Live load lists it (account cards repeat the names they come from). */
const listed = (page, name) => page.locator('main .monitor-computer-link').getByText(name, { exact: true })
const open = (page, query) => page.goto(`${ADMIN_URL}/e2e/dev/index.html?page=dashboard&${query}`,
  { timeout: 90_000 })
const release = async (page) => {
  await page.waitForFunction(() => window.computerReadHeld?.())
  await page.evaluate(() => window.releaseComputerRead())
}

export const checkComputerCache = async (browser, output) => {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ locale: 'en-GB', hasTouch: width === 390,
      viewport: { height: 900, width } })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    const press = (locator) => width === 390 ? locator.tap() : locator.click()
    page.on('pageerror', (error) => errors.push(String(error)))
    await open(page, 'cache=on')
    try { await row(page, STUDIO).waitFor() } catch (error) {
      throw new Error(`Machines › Live load did not render. Page errors: ${JSON.stringify(errors)}`, { cause: error })
    }
    await row(page, THINKPAD).locator('[data-computer-presence="offline"]').waitFor()
    await row(page, STUDIO).locator('[data-computer-presence="online"]').waitFor()
    await computerScreenshot(page, resolve(output, `computer-list-${width}.png`))
    for (const [id, state] of [[STUDIO, 'online'], [THINKPAD, 'offline']]) {
      await openMachine(page, NAMES[id], press)
      await page.locator(`main [data-computer-presence="${state}"]:visible`).first().waitFor()
      await page.locator('main').getByText(state === 'online' ? 'Top processes' : 'Not answering',
        { exact: false }).first().waitFor()
      assert.equal(await page.locator('main').getAttribute('data-fixture-path'), `/dev/computers/${id}`)
      if (width !== 390) {
        assert.equal(await page.getByTestId('dev-machines').getAttribute('aria-current'), 'page')
      }
      await computerScreenshot(page, resolve(output, `computer-${state}-${width}.png`))
      const dot = page.locator(`main [data-computer-presence="${state}"]:visible`).first()
      const box = await dot.boundingBox()
      assert.ok(box && box.width <= 7 && box.height <= 7, 'header dot remains smaller than the computer mark')
      assert.notEqual(await dot.evaluate((element) => getComputedStyle(element).boxShadow), 'none')
      // The phone's Back leads to Machines; beside the pinned menu, Machines is the menu's row.
      await press(width === 390 ? page.locator('main').getByRole('button', { name: /Back/ }).first()
        : page.getByTestId('dev-machines'))
      await page.locator('main[data-fixture-path="/dev/machines"]').waitFor()
    }
    await page.evaluate(() => window.flushComputerCache())
    await open(page, 'cache=hold&inventory=changed')
    // This response cannot finish until explicitly released: these are restored rows.
    await row(page, STUDIO).waitFor()
    assert.equal(await row(page, MAXIS).locator('[data-computer-presence="online"]').count(), 1)
    assert.equal(await listed(page, 'Maxis renamed').count(), 0)
    await computerScreenshot(page, resolve(output, `computer-cached-${width}.png`))
    await release(page)
    await listed(page, 'Maxis renamed').waitFor()
    await listed(page, 'Build Mac').waitFor()
    await row(page, STUDIO).waitFor({ state: 'hidden' })
    await row(page, MAXIS).locator('[data-computer-presence="offline"]').waitFor()
    await page.evaluate(() => window.flushComputerCache())
    await page.reload()
    await listed(page, 'Maxis renamed').waitFor()
    assert.equal(await row(page, STUDIO).count(), 0, 'deleted computer does not return on reload')
    await release(page)
    await open(page, 'cache=on&inventory=unavailable')
    await listed(page, 'Maxis renamed').waitFor()
    await open(page, 'cache=hold&cacheScope=another-team')
    assert.equal(await row(page, MAXIS).count(), 0, 'another team restores no rows')
    await release(page)
    await row(page, STUDIO).waitFor()
    await page.evaluate(() => window.flushComputerCache())
    await open(page, 'cache=hold&cacheScope=another-team&state=first')
    await row(page, STUDIO).waitFor()
    await release(page)
    await row(page, STUDIO).waitFor({ state: 'hidden' })
    await page.evaluate(() => window.flushComputerCache())
    await page.reload()
    // Nothing connected: Machines is the way to connect a computer, not an empty monitor.
    await page.locator('main').getByTestId('dev-setup-doorway').waitFor()
    assert.equal(await row(page, STUDIO).count(), 0, 'successful empty inventory remains empty at startup')
    assert.deepEqual(errors, [])
    await context.close()
  }
}
