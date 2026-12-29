import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkFixtureStorage, markFixtureStorage } from '../support/fixture-storage.mjs'

const evidence = resolve(process.env.POPOVER_EVIDENCE_DIR ?? resolve(homedir(), '.nessie/testing/popover-dismiss'))
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_POPOVER_DISMISS_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
await mkdir(evidence, { recursive: true })
try {
  for (const touch of [false, true]) {
    const name = touch ? 'phone' : 'desktop'
    const context = await browser.newContext({ hasTouch: touch, viewport: { width: touch ? 390 : 1280, height: 900 } })
    await context.route('**/api/**', (route) => route.fulfill({ status: 401, json: { error: { message: 'Signed out fixture' } } }))
    const page = await context.newPage()
    await markFixtureStorage(page)
    const errors = []
    page.on('response', async (response) => {
      if (response.status() >= 500) {
        console.error(response.status(), response.url(), (await response.text()).slice(0, 1200))
      }
    })
    page.setDefaultTimeout(15_000)
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(error) })
    const press = (locator) => touch ? locator.tap() : locator.click()
    const button = (label) => page.getByRole('button', { name: label, exact: true })
    const menu = (label = 'Account actions') => page.getByRole('menu', { name: label, exact: true })
    const count = () => page.locator('[data-count]').innerText()
    const closed = async (label) => menu(label).waitFor({ state: 'detached' })
    let captured = false
    const open = async () => {
      await press(button('Open menu')); await menu().waitFor()
      if (!captured) {
        await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
        await page.screenshot({ path: resolve(evidence, name + '-open.png') })
        captured = true
      }
    }
    await page.goto(ADMIN_URL + '/e2e/overlay-layer/outside-press.html')
    await page.locator('[data-ready="true"]').waitFor()
    await checkFixtureStorage(page)

    await press(button('Recent channels'))
    await page.locator('.admin-topbar-menu').waitFor()
    await press(button('Underlying row'))
    await page.locator('.admin-topbar-menu').waitFor({ state: 'detached' })
    assert.equal(await count(), '0', 'history menu consumes its outside press')
    await page.locator('.admin-topbar-search-input').fill('topic')
    await page.locator('.admin-topbar-results').waitFor()
    await press(button('Open menu'))
    await page.locator('.admin-topbar-results').waitFor({ state: 'detached' })
    assert.equal(await count(), '0', 'search consumes its outside press')
    assert.equal(await menu().count(), 0, 'search dismissal does not open another menu')
    await press(page.locator('.admin-topbar-search-input'))
    await page.locator('.admin-topbar-results').waitFor()
    await page.keyboard.press('Escape')
    await open()
    await press(button('Underlying row'))
    await closed()
    assert.equal(await count(), '0', name + ': first press only dismisses')
    assert.equal(await page.locator('[data-presses]').innerText(), '0', 'no pointerdown reaches the row')
    await press(button('Underlying row'))
    assert.equal(await count(), '1', 'second press acts normally')
    await open()
    await press(page.getByRole('link', { name: 'Underlying link' }))
    await closed()
    assert.equal(new URL(page.url()).hash, '', 'outside press cannot navigate')
    await press(page.getByRole('link', { name: 'Underlying link' }))
    assert.equal(new URL(page.url()).hash, '#destination')
    await open()
    const input = page.getByRole('textbox', { name: 'Underlying input' })
    await press(input)
    await closed()
    assert.equal(await input.evaluate((node) => document.activeElement === node), false, 'outside input stays unfocused')
    await press(input)
    assert.equal(await input.evaluate((node) => document.activeElement === node), true)

    await open()
    await press(button('Open menu'))
    await closed()
    await open()
    await press(button('Menu choice'))
    assert.equal(await count(), '2', 'inside choices still work')
    await press(button('Submenu'))
    await menu('Child actions').waitFor()
    await press(button('Menu choice'))
    await closed('Child actions')
    assert.equal(await menu().isVisible(), true, 'only the child closes')
    assert.equal(await count(), '2', 'parent item does not activate through the child')
    await press(button('Menu choice'))
    assert.equal(await count(), '3')
    await press(button('Open higher dialog'))
    await press(button('Higher action'))
    assert.equal(await count(), '4', 'higher overlay keeps its controls')
    assert.equal(await menu().isVisible(), true, 'higher dialog does not unmount its menu owner')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: 'Higher dialog' }).waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await closed()

    const sections = page.getByRole('button', { name: 'Sections', exact: true })
    await open()
    await press(sections)
    await closed()
    assert.equal(await page.getByRole('listbox', { name: 'Sections' }).count(), 0, 'switching menus takes a second press')
    await press(sections)
    await page.getByRole('listbox', { name: 'Sections' }).waitFor()
    await press(button('Open menu'))
    await page.getByRole('listbox', { name: 'Sections' }).waitFor({ state: 'detached' })
    assert.equal(await count(), '4', 'production TabBar also consumes dismissal')
    assert.equal(await menu().count(), 0, 'dismissal does not open the other menu')
    await press(sections)
    await press(page.getByRole('option', { name: 'Second long section', exact: true }))
    assert.equal(await page.locator('[data-choice]').innerText(), 'two', 'dropdown choices still work')

    await press(button('Open dialog'))
    await press(button('Dialog menu'))
    await menu('Dialog choices').waitFor()
    await press(button('Dialog action'))
    await closed('Dialog choices')
    assert.equal(await count(), '4', 'dialog controls cannot activate through their menu')
    await press(button('Dialog action'))
    assert.equal(await count(), '5')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: 'Owner dialog' }).waitFor({ state: 'detached' })

    await press(button('Context actions'))
    await menu('Row actions').waitFor()
    if (touch) await page.touchscreen.tap(360, 50)
    else await press(button('Open menu'))
    await closed('Row actions')
    assert.equal(await count(), '5', 'context menu scrim or popover consumes dismissal')
    await press(button('Underlying row'))
    assert.equal(await count(), '6')
    await page.screenshot({ path: resolve(evidence, name + '-dismissed.png') })
    assert.deepEqual(errors, [], name + ': no browser errors')
    console.log(name + ': outside row/link/input, next press, toggle, nested menu, higher dialog, TabBar, modal menu and context menu passed')
    await context.close()
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
