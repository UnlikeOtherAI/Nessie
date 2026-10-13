import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installTransport } from './transport.mjs'

const output = resolve(process.env.APP_CURATION_SCREENSHOT_DIRECTORY ?? '../.nessie/app-curation/screenshots')
const server = await startAdmin({ reuseExisting: process.env.APP_CURATION_REUSE_SERVER === '1' })
const html = await (await fetch(ADMIN_URL)).text()
assert.ok(html.includes('@vite/client'), 'own admin source server is healthy')
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, viewport: { height: 900, width } })
    await context.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
    const state = await installTransport(context), page = await context.newPage(), errors = []
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => { errors.push(String(error)); console.log('Browser error:', String(error)) })
    page.on('console', (message) => { if (message.type() === 'error') console.log('Browser console:', message.text()) })
    page.on('response', (response) => {
      if (response.status() >= 500) console.log('Failed module:', response.url())
    })
    const open = async () => {
      await page.getByText('Public guide', { exact: true }).first().waitFor()
      const button = page.getByRole('button', { name: 'Edit', exact: true }).filter({ visible: true })
      if (!await button.last().click({ timeout: 1500 }).then(() => true).catch(() => false)) {
        await page.getByRole('button', { name: 'More page actions', exact: true }).filter({ visible: true }).first().click()
        await page.getByRole('menu').getByText('Edit', { exact: true }).click()
      }
      try { await page.getByLabel(/^Name/).waitFor() } catch (error) {
        await page.screenshot({ path: resolve(output, `failed-editor-${width}.png`) })
        console.log('Editor state:', await page.getByRole('dialog').innerText().catch(() => 'No dialog'))
        console.log('Curation calls:', JSON.stringify(state.calls.filter((call) => call.path.includes('/curation'))))
        throw error
      }
    }
    const shoot = async (name) => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await page.screenshot({ animations: 'disabled', path: resolve(output, `${name}-${width}.png`) })
    }
    await page.goto(`${ADMIN_URL}/admin/apps/public-guide`)
    await page.getByText('Public guide', { exact: true }).first().waitFor({ timeout: 90_000 })
    await page.screenshot({ path: resolve(output, `detail-${width}.png`) })
    await open()
    assert.equal(await page.getByLabel(/^Name/).evaluate((node) => node === document.activeElement), true)
    await shoot('editor')
    await page.getByLabel('Short description', { exact: true }).fill('Clear instructions for project work.')
    await page.getByLabel('Classification', { exact: true }).selectOption('checked')
    await page.getByTestId('app-curation-save').click()
    await page.getByTestId('app-curation-check-status').filter({ hasText: 'Check: Checking…' }).waitFor()
    assert.equal(state.app.shortDescription, 'Read project information.', 'draft preserves live app')
    await shoot('pending')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.reload()
    await open()
    assert.equal(await page.getByLabel('Short description', { exact: true }).inputValue(),
      'Clear instructions for project work.', 'draft survives reload and reopen')
    state.finishCheck()
    await page.getByTestId('app-curation-apply').waitFor()
    await shoot('checked')
    await page.getByTestId('app-curation-apply').click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.reload()
    await page.getByText('Public guide', { exact: true }).first().waitFor()
    assert.equal(state.app.classification, 'checked')
    await open()
    assert.equal(await page.getByLabel('Short description', { exact: true }).inputValue(),
      'Clear instructions for project work.', 'applied text survives refresh')
    await page.getByLabel('Description', { exact: true }).fill('Unsaved instructions retained after a conflict.')
    state.failNext = 409
    await page.getByTestId('app-curation-save').click()
    await page.getByRole('button', { name: 'Reload latest' }).click()
    await page.getByText('Copy of your unsaved changes', { exact: true }).click()
    assert.ok((await page.getByLabel('Copy of your unsaved changes').inputValue()).includes('Unsaved instructions retained'))
    await shoot('conflict')
    await page.keyboard.press('Escape')
    state.denied = true
    await page.reload()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByText('You do not have access to edit this app.', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('app-curation-save').count(), 0)
    await shoot('denied')
    await page.keyboard.press('Escape')
    state.denied = false; state.superAdmin = false
    await page.reload()
    await page.getByText('Public guide', { exact: true }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: 'Edit', exact: true }).count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`App curation real-route journeys passed: ${output}`)
} finally {
  await browser.close()
  await stopProcess(server)
}
