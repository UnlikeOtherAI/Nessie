import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const STUDIO = '11111111-0000-4000-8000-000000000001'
const MAXIS = '11111111-0000-4000-8000-000000000002'
const THINKPAD = '11111111-0000-4000-8000-000000000003'
const row = (page, id) => page.getByTestId(`dev-computer-${id}`)
const open = (page, query) => page.goto(`${ADMIN_URL}/e2e/dev/index.html?${query}`, { timeout: 90_000 })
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
    page.on('pageerror', (error) => errors.push(String(error)))
    await open(page, 'cache=on')
    await row(page, STUDIO).waitFor()
    await row(page, THINKPAD).locator('[data-computer-presence="offline"]').waitFor()
    await row(page, STUDIO).locator('[data-computer-presence="online"]').waitFor()
    await page.screenshot({ path: resolve(output, `computer-list-${width}.png`), fullPage: true })
    for (const [id, state] of [[STUDIO, 'online'], [THINKPAD, 'offline']]) {
      await row(page, id).click()
      await page.locator(`main [data-computer-presence="${state}"]:visible`).first().waitFor()
      await page.locator('main').getByText(state === 'online' ? 'Top processes' : 'Readings appear when',
        { exact: false }).first().waitFor()
      await page.screenshot({ path: resolve(output, `computer-${state}-${width}.png`), fullPage: true })
      await page.locator('main').getByRole('button', { name: /Back/ }).first().click()
      await row(page, STUDIO).waitFor()
    }
    await page.evaluate(() => window.flushComputerCache())
    await open(page, 'cache=hold&inventory=changed')
    // This response cannot finish until explicitly released: these are restored rows.
    await row(page, STUDIO).waitFor()
    assert.equal(await row(page, MAXIS).locator('[data-computer-presence="online"]').count(), 1)
    assert.equal(await page.getByText('Maxis renamed', { exact: true }).count(), 0)
    await page.screenshot({ path: resolve(output, `computer-cached-${width}.png`), fullPage: true })
    await release(page)
    await page.getByText('Maxis renamed', { exact: true }).waitFor()
    await page.getByText('Build Mac', { exact: true }).waitFor()
    await row(page, STUDIO).waitFor({ state: 'hidden' })
    await row(page, MAXIS).locator('[data-computer-presence="offline"]').waitFor()
    await page.evaluate(() => window.flushComputerCache())
    await page.reload()
    await page.getByText('Maxis renamed', { exact: true }).waitFor()
    assert.equal(await row(page, STUDIO).count(), 0, 'deleted computer does not return on reload')
    await release(page)
    await open(page, 'cache=on&inventory=unavailable')
    await page.getByText('Maxis renamed', { exact: true }).waitFor()
    await open(page, 'cache=hold&cacheScope=another-team')
    assert.equal(await page.getByTestId(`dev-computer-${MAXIS}`).count(), 0, 'another team restores no rows')
    await release(page)
    await row(page, STUDIO).waitFor()
    await page.evaluate(() => window.flushComputerCache())
    await open(page, 'cache=hold&cacheScope=another-team&state=first')
    await row(page, STUDIO).waitFor()
    await release(page)
    await row(page, STUDIO).waitFor({ state: 'hidden' })
    await page.evaluate(() => window.flushComputerCache())
    await page.reload()
    await page.getByRole('navigation', { name: 'Dev' }).getByText('No computer is connected yet.').waitFor()
    assert.equal(await row(page, STUDIO).count(), 0, 'successful empty inventory remains empty at startup')
    assert.deepEqual(errors, [])
    await context.close()
  }
}
