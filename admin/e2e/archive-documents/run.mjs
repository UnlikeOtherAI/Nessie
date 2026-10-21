import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { archiveId, extractedFolderId, folderId, installDocumentFixtures,
  nestedId, spaceId } from '../document-reader/fixtures.mjs'

const artifacts = resolve(process.env.NESSIE_ARCHIVE_ARTIFACTS_DIR ?? 'e2e/screenshots/archive-documents')
await mkdir(artifacts, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, isMobile: width === 390,
      viewport: { width, height: 900 } })
    const fixture = await installDocumentFixtures(context, { includeArchive: true })
    const page = await context.newPage()
    const errors = []
    const consoleErrors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.setDefaultTimeout(30_000)
    const row = (id) => page.locator(`[data-finder-row="${id}"]`).last()
    try {
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=columns`)
      await row(folderId).click()
      await row(nestedId).click()
      const beforePath = new URL(page.url()).pathname
      await row(archiveId).click()
      const dialog = page.getByRole('dialog', { name: 'Photos.tar.gz' })
      await dialog.getByText('This file is still archived.').waitFor()
      await dialog.getByText('notes.txt').waitFor()
      assert.equal(new URL(page.url()).pathname, beforePath, 'archive opens over the folder')
      await page.screenshot({ path: resolve(artifacts, `after-archive-${width}.png`), animations: 'disabled' })
      if (width === 1280) {
        await dialog.getByRole('button', { name: 'Close' }).last().click()
        await row(archiveId).click({ button: 'right' })
        await page.getByRole('menuitem', { name: 'Unarchive' }).click()
      } else {
        await dialog.getByRole('button', { name: 'Unarchive' }).click()
      }
      await row(extractedFolderId).waitFor()
      assert.equal(await row(archiveId).count() > 0, true, 'original archive remains')
      await page.screenshot({ path: resolve(artifacts, `after-unarchive-${width}.png`), animations: 'disabled' })
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled.filter((call) => call.pathname !== '/api/site-agent/pilot'), [])
      console.log(`Archive Documents ${width}px: dialog and unarchive passed`)
    } catch (error) {
      await page.screenshot({ path: resolve(artifacts, `failure-${width}.png`), animations: 'disabled' })
      console.error({ url: page.url(), errors, consoleErrors, unhandled: fixture.unhandled,
        maxTouchPoints: await page.evaluate(() => navigator.maxTouchPoints),
        body: (await page.locator('body').innerText()).slice(0, 1200) })
      throw error
    } finally {
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
