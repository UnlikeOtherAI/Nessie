import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseScreenBarMessage } from '@nessie/screen-bar'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/screen-bar')
await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const mode of ['web', 'ios', 'android']) {
    for (const width of mode === 'web' ? [1280, 390] : [390]) {
      const context = await browser.newContext({ viewport: { width, height: 844 } })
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
      await page.getByRole('button', { name: 'Open detail', exact: true }).click()
      await page.getByRole('heading', { name: 'Room', exact: true }).waitFor()
      if (mode === 'web') {
        assert.ok(await page.getByRole('heading', { name: 'Room', exact: true }).isVisible())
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
          ['item', 'separator', 'note'])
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
      assert.deepEqual(errors, [])
      await context.close()
    }
  }
  console.log('screen-bar e2e: web panels at 1280/390 and native iOS/Android wire/handlers passed')
} finally {
  await browser.close()
  await stopProcess(admin)
}
