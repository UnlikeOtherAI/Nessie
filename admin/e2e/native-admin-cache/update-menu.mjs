import assert from 'node:assert/strict'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { openNativeCacheContext, waitForNativeCache } from './browser.mjs'
import { serveAdminCache } from './server.mjs'
import { writeNativeAdminBundle } from '../../scripts/native-admin-bundle.mjs'

const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE)
const before = process.env.NATIVE_ADMIN_CACHE_BEFORE === '1'
await mkdir(output, { recursive: true })
const viewports = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } }
for (const [device, viewport] of Object.entries(viewports)) {
  const directory = resolve(output, device, 'server')
  await cp(resolve(process.env.NATIVE_ADMIN_CACHE_DIST), directory, { recursive: true })
  const pointer = resolve(directory, '.nessie-native-admin-version.json')
  const original = JSON.parse(await readFile(pointer, 'utf8')).version
  const fixture = await serveAdminCache({ directory, latencyMs: 0, bytesPerSecond: 100_000_000 })
  const context = await openNativeCacheContext(resolve(output, device, 'profile'), {
    viewport, formFactor: device === 'phone' ? 'phone' : 'ipad',
  })
  const page = context.pages()[0]
  page.setDefaultTimeout(30_000)
  const popup = page.getByRole('dialog', { name: 'Update Nessie?', exact: true })
  const menu = page.getByRole('menu', { name: 'Account menu', exact: true })
  const toggleMenu = async () => {
    const avatar = page.getByRole('button', { name: 'Account menu', exact: true }).filter({ visible: true }).first()
    if (await page.evaluate(() => typeof window.__nessieToggleAccountMenu === 'function')) {
      await page.evaluate(() => window.__nessieToggleAccountMenu())
    } else await avatar.click()
  }
  const openMenu = async () => {
    if (await menu.isVisible()) return
    await toggleMenu()
    await menu.waitFor()
  }
  try {
    await page.goto(`${fixture.origin}/channels`)
    await page.getByText('CTO conversation 1', { exact: true }).first().waitFor()
    await waitForNativeCache(page, original)
    await openMenu()
    assert.equal(await menu.getByRole('button', { name: 'Update Nessie', exact: true }).count(), 0)
    await toggleMenu()
    await menu.waitFor({ state: 'hidden' })
    await writeFile(resolve(directory, 'native-cache-release.txt'), 'user menu update')
    await writeNativeAdminBundle(directory)
    const latest = JSON.parse(await readFile(pointer, 'utf8')).version
    await page.keyboard.press('Control+r')
    await popup.waitFor()
    await popup.getByRole('button', { name: 'Not now', exact: true }).click()
    await popup.waitFor({ state: 'hidden' })
    await openMenu()
    const button = menu.getByRole('button', { name: 'Update Nessie', exact: true })
    if (!before) await button.waitFor()
    assert.equal(await button.count(), before ? 0 : 1)
    await menu.getByText('Reader', { exact: true }).waitFor()
    // Let the shared popover's entrance transition settle before capturing evidence.
    await page.waitForTimeout(500)
    if (process.env.NATIVE_ADMIN_CACHE_SCREENSHOTS !== '0') {
      await page.screenshot({ path: resolve(output, `${device}-menu.png`), animations: 'disabled' })
    }
    if (!before) {
      await button.click()
      await popup.waitFor()
      assert.equal(await menu.count(), 0)
      await popup.getByRole('button', { name: 'Not now', exact: true }).click()
      // Full document restart must rediscover the dismissed update for the menu.
      await page.goto(`${fixture.origin}/channels`)
      await page.getByText('CTO conversation 1', { exact: true }).first().waitFor()
      await openMenu()
      await button.click()
      await popup.waitFor()
      const manifest = JSON.parse(await readFile(resolve(directory, '.nessie-native-admin/manifests', `${latest}.json`), 'utf8'))
      const file = manifest.files.find((entry) => entry.url === '/native-cache-release.txt')
      fixture.corrupt(`/.nessie-native-admin/objects/${file.sha256}.txt`)
      await popup.getByRole('button', { name: 'Update', exact: true }).click()
      await popup.getByRole('alert').waitFor()
      fixture.corrupt(null)
      await popup.getByRole('button', { name: 'Update', exact: true }).click()
      await page.waitForFunction((version) => document.querySelector('meta[name="nessie-admin-release"]')?.content === version, latest)
      await page.getByText('CTO conversation 1', { exact: true }).first().waitFor()
      await openMenu()
      assert.equal(await button.count(), 0)
    }
    process.stdout.write(`PASS ${device} ${before ? 'base' : 'updated'} user menu\n`)
  } catch (error) {
    await writeFile(resolve(output, `${device}-failure.txt`), await page.locator('body').innerText())
    throw error
  } finally {
    await context.close()
    await fixture.close()
  }
}
