import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseScreenBarMessage } from '@nessie/screen-bar'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { verifyNativeMenus } from './native-menus.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/screen-bar-b1')
await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  await verifyNativeMenus(browser, ADMIN_URL, output)
  for (const mode of ['web', 'ios', 'android']) {
    for (const width of mode === 'web' ? [1280, 390] : [390]) {
      const context = await browser.newContext({
        viewport: { width, height: 844 }, hasTouch: width < 600, isMobile: width < 600,
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      if (mode !== 'web') await page.addInitScript((platform) => {
        window.__nessieNativeShell = { platform, formFactor: 'phone' }
        window.__screenBarMessages = []
        window.ReactNativeWebView = { postMessage: (raw) => {
          const message = JSON.parse(raw)
          if (message.type === 'nessie:screen-bar') window.__screenBarMessages.push(message)
        } }
      }, mode)
      await page.goto(`${ADMIN_URL}/e2e/screen-bar/index.html`)
      await page.getByRole('button', { name: 'Open detail', exact: true }).waitFor()
      if (mode !== 'web') {
        await page.waitForFunction(() => window.__screenBarMessages?.at(-1)?.bar?.leading?.kind === 'team')
        const root = await page.evaluate(() => window.__screenBarMessages.at(-1))
        assert.ok(parseScreenBarMessage(root), JSON.stringify(root))
        assert.deepEqual(root.bar.items.map((item) => item.id), ['shared', 'recents', 'alerts', 'focus', 'account'])
        assert.equal(await page.locator('header').count(), 0)
      }
      assert.ok(await page.evaluate((viewportWidth) => document.documentElement.scrollWidth <= viewportWidth, width), 'hidden measurements do not widen the document')
      await page.screenshot({ path: resolve(output, `${mode}-${width}-root.png`) })
      if (mode === 'web' && width === 390) {
        assert.equal(await page.locator('h1.sr-only').count(), 1)
        assert.equal(await page.locator('[data-icon="moon"]').count(), 2, 'live and measured Focus use the registry')
        await page.getByRole('button', { name: 'Focus', exact: true }).click()
        await page.waitForFunction(() => document.querySelector('button[data-page-header-action="focus"]')?.getAttribute('aria-pressed') === 'true')
        await page.getByRole('button', { name: 'Account menu', exact: true }).click()
        assert.deepEqual(await page.evaluate(() => window.__screenBarEvents), ['focus', 'account'])
      }
      await page.getByRole('button', { name: 'Open detail', exact: true }).click()
      await page.getByRole('heading', { name: 'Room', exact: true }).waitFor()
      if (mode === 'web') {
        assert.ok(await page.getByRole('heading', { name: 'Room', exact: true }).isVisible())
        const primary = page.locator('button[data-page-header-action="shared"]:visible')
        assert.equal(await primary.getAttribute('aria-pressed'), 'true')
        assert.match(await primary.getAttribute('class'), /page-header-action-danger/)
        assert.equal(await primary.locator('[data-icon="star"]').count(), 1)
        await primary.click()
        assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'detail:0')
        const openMore = async () => {
          const more = page.getByRole('button', { name: 'More page actions', exact: true })
          if (await more.getAttribute('aria-expanded') !== 'true') await more.click()
        }
        const options = page.locator('button[data-page-header-action="options"]:visible')
        if (await options.count()) await options.click()
        else await openMore()
        const option = page.getByRole('menuitemcheckbox', { name: 'Option Selected detail', exact: true })
        assert.equal(await option.getAttribute('aria-checked'), 'true')
        assert.equal(await page.getByRole('menuitem', { name: 'Unavailable', exact: true }).isDisabled(), true)
        assert.ok(await page.getByText('A note', { exact: true }).isVisible())
        await page.waitForFunction(() => {
          const menu = document.querySelector('[role="menu"]')
          return menu && getComputedStyle(menu).opacity === '1'
        })
        await page.screenshot({ path: resolve(output, `${mode}-${width}-menu.png`) })
        await option.click()
        assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'option')
        const save = page.locator('button[data-page-header-action="submit"]:visible')
        if (await save.count()) await save.click()
        else { await openMore(); await page.getByRole('menuitem', { name: 'Save', exact: true }).click() }
        assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'submit')
        const toggle = page.getByRole('switch', { name: 'Archived', exact: true })
        if (await toggle.isVisible()) await toggle.click()
        else { await openMore(); await page.getByRole('menuitemcheckbox', { name: 'Archived', exact: true }).click() }
        assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'toggle:true')
        await page.getByRole('button', { name: 'Toggle disabled', exact: true }).click()
        assert.equal(await primary.isDisabled(), true)
        await page.screenshot({ path: resolve(output, `${mode}-${width}-disabled.png`) })
        await page.getByRole('button', { name: 'Toggle disabled', exact: true }).click()
        await page.getByRole('button', { name: 'New handler', exact: true }).click()
        await primary.click()
        assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'detail:1')
        assert.ok(await page.evaluate((viewportWidth) => document.documentElement.scrollWidth <= viewportWidth, width), 'detail stays within the viewport')
        await page.screenshot({ path: resolve(output, `${mode}-${width}-detail.png`) })
        await page.getByRole('button', { name: 'Toggle panel', exact: true }).click()
        assert.equal(await page.locator('h2').filter({ hasText: 'Browser' }).count(), 1)
      } else {
        await page.waitForFunction(() => window.__screenBarMessages?.at(-1)?.bar?.title === 'Room')
        const detail = await page.evaluate(() => window.__screenBarMessages.at(-1))
        assert.ok(parseScreenBarMessage(detail))
        assert.equal(detail.bar.subtitle, 'Connected account')
        assert.equal(detail.bar.leading.kind, 'back')
        assert.ok(!detail.bar.items.some((item) => item.id === 'focus'))
        assert.deepEqual(detail.bar.items.find((item) => item.id === 'options').entries.map((entry) => entry.kind),
          ['item', 'item', 'separator', 'note'])
        await page.evaluate(({ layerKey }) => {
          window.__nessieScreenBarAction('channels:0:root', 'shared')
          window.__nessieScreenBarAction(layerKey, 'shared')
          window.__nessieScreenBarAction(layerKey, 'options', 'separator')
          window.__nessieScreenBarAction(layerKey, 'options', 'option')
          window.__nessieScreenBarAction(layerKey, 'submit')
          window.__nessieScreenBarAction(layerKey, 'toggle')
        }, detail)
        assert.deepEqual(await page.evaluate(() => window.__screenBarEvents), ['root', 'detail:0', 'option', 'submit', 'toggle:true'])
        await page.getByRole('button', { name: 'New handler', exact: true }).click()
        await page.evaluate(({ layerKey }) => window.__nessieScreenBarAction(layerKey, 'shared'), detail)
        assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'detail:1')
        await page.getByRole('button', { name: 'Toggle disabled', exact: true }).click()
        await page.evaluate(({ layerKey }) => window.__nessieScreenBarAction(layerKey, 'shared'), detail)
        assert.equal(await page.evaluate(() => window.__screenBarEvents.at(-1)), 'detail:1')
        await page.getByRole('button', { name: 'Toggle panel', exact: true }).click()
        await page.waitForFunction(() => window.__screenBarMessages.at(-1)?.bar?.title === 'Browser')
        assert.equal(await page.locator('h2.sr-only').count(), 1)
        await page.evaluate(({ layerKey }) => window.__nessieScreenBarBack(layerKey), detail)
        await page.waitForFunction(() => window.__screenBarMessages.at(-1)?.bar?.title === 'Room')
      }
      await page.screenshot({ path: resolve(output, `${mode}-${width}.png`) })
      if (mode === 'web') {
        const link = page.locator('a[data-page-header-action="link"]:visible')
        if (await link.count()) await link.click()
        else {
          await page.getByRole('button', { name: 'More page actions', exact: true }).first().click()
          await page.getByRole('menuitem', { name: 'Related channel', exact: true }).click()
        }
        await page.waitForFunction(() => document.querySelector('main')?.getAttribute('data-fixture-path') === '/channels/linked')
      }
      assert.deepEqual(errors, [])
      await context.close()
    }
  }
  for (const fixture of ['channels-root', 'other-root']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    await page.addInitScript(() => {
      window.__nessieNativeShell = { platform: 'ios', formFactor: 'phone' }
      window.__fixtureMessages = []
      window.ReactNativeWebView = { postMessage: (raw) => window.__fixtureMessages.push(JSON.parse(raw)) }
    })
    await page.goto(`${ADMIN_URL}/e2e/screen-bar/index.html?fixture=${fixture}`)
    await page.waitForFunction(() => window.__fixtureMessages.some((message) => message.type === 'nessie:screen-bar'))
    const messages = await page.evaluate(() => window.__fixtureMessages)
    const bar = messages.findLast((message) => message.type === 'nessie:screen-bar')
    assert.ok(parseScreenBarMessage(bar))
    assert.deepEqual(bar.bar.items.map((item) => item.id), fixture === 'channels-root'
      ? ['recents', 'alerts', 'focus', 'account'] : ['recents', 'alerts'])
    assert.ok(messages.some((message) => message.type === 'nessie:route' && message.path === (fixture === 'channels-root' ? '/channels' : '/projects')))
    assert.ok(messages.some((message) => message.type === 'nessie:team' && message.name === 'Example team'))
    assert.ok(messages.some((message) => message.type === 'nessie:account' && message.userPresence === 'online'))
    await context.close()
  }
  console.log('screen-bar e2e: web panels at 1280/390 and native iOS/Android wire/handlers passed')
} finally {
  await browser.close()
  await stopProcess(admin)
}
