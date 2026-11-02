import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
const artifacts = resolve('e2e/screenshots/navigation-forms')
await mkdir(artifacts, { recursive: true })
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=replies`)
    await page.getByText('Selected reply', { exact: true }).waitFor()
    await page.evaluate(() => window.formsFixture.allowWrite())
    await page.getByRole('button', { name: 'New reply', exact: true }).click()
    const dialog = page.getByRole('dialog')
    const title = dialog.getByLabel('Title', { exact: false })
    await title.click()
    await title.fill('Owner reviewed reply')
    await dialog.getByLabel('Reply', { exact: false }).fill('The exact owner-written answer.')
    await dialog.getByRole('button', { name: 'Save reply', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    const publish = await page.evaluate(() => window.formsFixture.calls.find((call) =>
      typeof call === 'object' && call.path.endsWith('/publish')))
    assert.deepEqual(publish.body, { expectedVersionId: '00000000-0000-4000-8000-000000000612' })
    await page.getByRole('status').getByText('“Owner reviewed reply” is ready to use.').waitFor()
    await page.screenshot({ path: resolve(artifacts, `saved-reply-pinned-${width}.png`), fullPage: true })
    await page.close()
  }
  console.log('Saved reply publication pins the owner-written version at 390 and 1280 pixels.')
} finally { await browser.close(); await stopProcess(admin) }
