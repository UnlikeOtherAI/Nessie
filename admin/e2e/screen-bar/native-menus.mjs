import assert from 'node:assert/strict'
import { resolve } from 'node:path'

/** Exercise native taps through the actual web menu host, not a recreated sheet. */
export const verifyNativeMenus = async (browser, adminUrl, output) => {
  for (const [platform, formFactor, width] of [['ios', 'phone', 390], ['android', 'phone', 390],
    ['ios', 'tablet', 1024], ['android', 'tablet', 1024]]) {
    console.log(`native menu fixture: ${platform} ${formFactor}`)
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.addInitScript(({ platform, formFactor }) => {
      window.__nessieNativeShell = { platform, formFactor }
      window.__nativeMenuMessages = []
      window.ReactNativeWebView = { postMessage: (raw) => window.__nativeMenuMessages.push(JSON.parse(raw)) }
    }, { platform, formFactor })
    await page.goto(`${adminUrl}/e2e/screen-bar/index.html`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    await page.getByRole('button', { name: 'Open detail', exact: true }).click()
    await page.getByRole('heading', { name: 'Room', exact: true }).waitFor()
    await page.waitForFunction(() => window.__screenBarReady?.('channels:1:detail'))
    const layer = 'channels:1:detail'
    const open = async (menuId = 'options', itemIds = []) => {
      await page.evaluate(({ layer, menuId, itemIds }) => window.__nessieScreenBarMenu(layer, menuId, itemIds),
        { layer, menuId, itemIds })
    }
    const menu = page.getByRole('menu', { name: 'Options', exact: true })
    await open()
    await menu.waitFor({ state: 'visible' })
    assert.equal(await page.getByRole('menuitemcheckbox', { name: 'Option Selected detail' }).getAttribute('aria-checked'), 'true')
    assert.equal(await page.getByRole('menuitem', { name: 'Unavailable' }).isDisabled(), true)
    assert.ok(await page.getByText('A note', { exact: true }).isVisible())
    await page.waitForFunction(() => {
      const menu = document.querySelector('[role="menu"][aria-label="Options"]')
      return menu && getComputedStyle(menu).opacity === '1'
    })
    const rect = await menu.boundingBox()
    assert.ok(rect && Math.abs(width - 12 - rect.x - rect.width) < 2, 'menu aligns with the viewport right edge')
    assert.ok(rect.y >= 0 && rect.y < 20, 'header menu opens directly below the native band')
    await page.screenshot({ path: resolve(output, `${platform}-${formFactor}-web-menu.png`) })
    await page.getByRole('menuitemcheckbox', { name: 'Option Selected detail' }).click()
    assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'option')
    await menu.waitFor({ state: 'hidden' })
    await open()
    await menu.waitFor({ state: 'visible' })
    await open()
    await menu.waitFor({ state: 'hidden' })

    await open(null, ['shared', 'options', 'submit', 'toggle'])
    const overflow = page.getByRole('menu', { name: 'More page actions', exact: true })
    await overflow.waitFor({ state: 'visible' })
    await page.getByRole('menuitem', { name: 'Save', exact: true }).click()
    assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'submit')
    await overflow.waitFor({ state: 'hidden' })
    await open(null, ['toggle'])
    await page.getByRole('menuitemcheckbox', { name: 'Archived', exact: true }).click()
    assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'toggle:true')
    await overflow.waitFor({ state: 'hidden' })

    await open()
    await menu.waitFor({ state: 'visible' })
    await page.getByRole('menuitemcheckbox', { name: 'Option Selected detail' }).focus()
    await page.keyboard.press('End')
    assert.equal(await page.evaluate(() => document.activeElement.textContent.includes('Option')), true,
      'keyboard traversal skips disabled menu rows')
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })

    await open()
    await menu.waitFor({ state: 'visible' })
    await page.evaluate(() => window.__nessieScreenBarBack('channels:1:detail'))
    await menu.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('main').getAttribute('data-fixture-path'), '/channels/room')
    await open()
    await menu.waitFor({ state: 'visible' })
    // Native hardware Back consumes the transient lane before invoking route Back on all form factors.
    await page.evaluate(() => window.__nessieCloseTransientMenus())
    await menu.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('main').getAttribute('data-fixture-path'), '/channels/room')
    await open()
    await menu.waitFor({ state: 'visible' })
    await page.evaluate(() => window.__nessieScreenBarAction('channels:1:detail', 'shared'))
    await menu.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'detail:0')

    await open()
    await menu.waitFor({ state: 'visible' })
    await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')))
    await menu.waitFor({ state: 'hidden' })
    await open()
    await menu.waitFor({ state: 'visible' })
    await page.getByRole('button', { name: 'Toggle panel', exact: true }).click()
    await menu.waitFor({ state: 'hidden' })
    await open()
    assert.equal(await menu.count(), 0, 'replaced publisher rejects an old menu id')
    await page.getByRole('button', { name: 'Toggle panel', exact: true }).click()

    await open()
    await menu.waitFor({ state: 'visible' })
    await page.evaluate(() => window.__nessieToggleTabMenu())
    await menu.waitFor({ state: 'hidden' })
    await page.getByRole('menuitem', { name: 'Admin', exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `${platform}-${formFactor}-more-tab.png`) })
    await page.evaluate(() => window.__nessieToggleTabMenu())
    await overflow.waitFor({ state: 'hidden' })
    await page.evaluate(() => window.__nessieToggleTabMenu())
    await page.getByRole('menuitem', { name: 'Search', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('main')?.getAttribute('data-fixture-path') === '/search')
    await overflow.waitFor({ state: 'hidden' })
    await open()
    assert.equal(await menu.count(), 0, 'retired screen menu stays closed after navigation')
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('native web menus: iOS/Android phone/tablet placement, selection, More, keyboard, Back and stale-source checks passed')
}
