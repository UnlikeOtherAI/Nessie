import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { archiveId, extractedFileId, extractedFolderId, folderId, installDocumentFixtures,
  nestedId, spaceId } from '../document-reader/fixtures.mjs'

const capture = process.argv.includes('--capture')
const artifacts = resolve(process.env.NESSIE_ARCHIVE_ARTIFACTS_DIR ?? 'e2e/screenshots/archive-documents')
if (capture) await mkdir(artifacts, { recursive: true })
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
      await dialog.getByText(/Compressed file\. Its contents/).waitFor()
      await dialog.getByText('notes.txt').waitFor()
      const listFrames = await dialog.locator('.record-list-frame').evaluate((list) => {
        let count = 0
        for (let element = list; element && element.getAttribute('role') !== 'dialog';
          element = element.parentElement) {
          const style = getComputedStyle(element)
          if (style.borderTopStyle !== 'none' && parseFloat(style.borderTopWidth) > 0) count += 1
        }
        return count
      })
      assert.equal(listFrames, 1, 'archive entries have one surrounding frame')
      assert.equal(await dialog.getByText('Files in archive: 1').count(), 0)
      await dialog.getByRole('button', { name: 'Preview notes.txt' }).click()
      await dialog.getByText('hello').waitFor()
      await dialog.getByRole('button', { name: 'Preview notes.txt' }).click()
      assert.equal(new URL(page.url()).pathname, beforePath, 'archive opens over the folder')
      if (capture) await page.screenshot({ path: resolve(artifacts, `after-archive-${width}.png`), animations: 'disabled' })
      if (width === 1280) {
        await dialog.getByRole('button', { name: 'Close' }).last().click()
        await row(archiveId).click({ button: 'right' })
        await page.getByRole('menuitem', { name: 'Unarchive' }).click()
      } else {
        await dialog.getByRole('button', { name: 'Close' }).last().click()
        const bounds = await row(archiveId).boundingBox()
        assert.ok(bounds)
        const touch = await context.newCDPSession(page)
        const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
        await page.waitForTimeout(580)
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await page.getByRole('menuitem', { name: 'Unarchive' }).waitFor()
        await page.getByRole('menuitem', { name: 'Unarchive' }).click()
      }
      await row(extractedFileId).waitFor()
      await page.getByText('“Photos” is ready beside the archive.').waitFor()
      assert.equal(await page.getByText('Open folder', { exact: true }).count(), 0)
      if (width === 1280) {
        assert.equal(await row(archiveId).getAttribute('aria-selected'), 'false')
        assert.equal(await row(extractedFolderId).getAttribute('aria-selected'), 'true')
      }
      if (capture) await page.screenshot({ path: resolve(artifacts, `after-unarchive-${width}.png`), animations: 'disabled' })
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=columns`)
      await row(folderId).click()
      await row(nestedId).click()
      await row(archiveId).waitFor()
      await row(extractedFolderId).waitFor()
      await row(archiveId).click()
      await dialog.getByRole('button', { name: 'Unarchive to “Photos”' }).click()
      await dialog.waitFor({ state: 'hidden' })
      await row(extractedFolderId).waitFor()
      assert.equal(fixture.documentFixture.listedPages.filter(entry => entry.id === extractedFolderId).length, 1)
      fixture.documentFixture.archiveConflict = true
      // Extraction opens the result; reload its parent before testing a separate name collision.
      await page.goto(`${ADMIN_URL}${beforePath}?view=columns`)
      await row(archiveId).click()
      await dialog.getByRole('button', { name: 'Unarchive to “Photos”' }).click()
      await dialog.getByText('A folder called “Photos” already exists here.').waitFor()
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled.filter((call) => call.pathname !== '/api/site-agent/pilot'), [])
      console.log(`Archive Documents ${width}px: dialog and unarchive passed`)
    } catch (error) {
      if (capture) await page.screenshot({ path: resolve(artifacts, `failure-${width}.png`), animations: 'disabled' })
      console.error({ url: page.url(), errors, consoleErrors, unhandled: fixture.unhandled,
        body: (await page.locator('body').innerText()).slice(0, 1200) })
      throw error
    } finally {
      await context.close()
    }
  }
  const readOnly = await browser.newContext({ hasTouch: true, isMobile: true,
    viewport: { width: 390, height: 900 } })
  try {
    await installDocumentFixtures(readOnly, { includeArchive: true, readOnly: true })
    const page = await readOnly.newPage()
    await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=columns`)
    await page.locator(`[data-finder-row="${folderId}"]`).last().click()
    await page.locator(`[data-finder-row="${nestedId}"]`).last().click()
    await page.locator(`[data-finder-row="${archiveId}"]`).last().click()
    const dialog = page.getByRole('dialog', { name: 'Photos.tar.gz' })
    await dialog.getByText('Only people who can edit this folder').waitFor()
    assert.equal(await dialog.getByRole('button', { name: /Unarchive/ }).count(), 0)
    if (capture) await page.screenshot({ path: resolve(artifacts, 'read-only-390.png'), animations: 'disabled' })
  } finally {
    await readOnly.close()
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
