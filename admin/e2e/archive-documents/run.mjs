import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { archiveId, extractedFileId, extractedFolderId, folderId, installDocumentFixtures,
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
      await dialog.getByText(/Compressed file\. Its contents/).waitFor()
      await dialog.getByText('notes.txt').waitFor()
      assert.equal(await dialog.getByText('Files in archive: 1').count(), 0)
      await dialog.getByRole('button', { name: 'Preview notes.txt' }).click()
      await dialog.getByText('hello').waitFor()
      await dialog.getByRole('button', { name: 'Preview notes.txt' }).click()
      assert.equal(new URL(page.url()).pathname, beforePath, 'archive opens over the folder')
      await page.screenshot({ path: resolve(artifacts, `after-archive-${width}.png`), animations: 'disabled' })
      if (width === 1280) {
        await dialog.getByRole('button', { name: 'Close' }).last().click()
        await row(archiveId).click({ button: 'right' })
        await page.getByRole('menuitem', { name: 'Unarchive' }).click()
      } else {
        await dialog.getByRole('button', { name: 'Close' }).last().click()
        const bounds = await row(archiveId).boundingBox()
        assert.ok(bounds)
        console.log('Archive row layers', await page.locator(`[data-finder-row="${archiveId}"]`).evaluateAll((nodes) =>
          nodes.map((node) => {
            const screen = node.closest('[data-phone-navigation-route]')
            return { inert: screen?.hasAttribute('inert'), hidden: screen?.hidden,
              layer: screen?.getAttribute('data-phone-navigation-layer'),
              route: screen?.getAttribute('data-phone-navigation-route') }
          })))
        await page.evaluate((id) => {
          window.archiveTouchEvents = []
          const node = document.querySelector(`[data-finder-row="${id}"]`)
          for (const type of ['pointerdown', 'pointerup', 'contextmenu']) {
            node.addEventListener(type, (event) => window.archiveTouchEvents.push({
              type, pointerType: event.pointerType, target: event.target.tagName,
            }))
          }
        }, archiveId)
        const touch = await context.newCDPSession(page)
        const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
        await page.waitForTimeout(800)
        console.log('Archive long press', await page.evaluate(() => window.archiveTouchEvents),
          'menus', await page.locator('[role="menu"]').count(),
          'visible', await page.locator('[role="menu"]:visible').count(),
          'items', await page.locator('[role="menuitem"]').allTextContents())
        console.log('Archive menu ancestors', await page.evaluate(() => {
          const rows = []
          for (let node = document.querySelector('[role="menu"]'); node && rows.length < 7; node = node.parentElement) {
            rows.push({ tag: node.tagName, className: node.className, hidden: node.hidden,
              inert: node.inert, display: getComputedStyle(node).display })
          }
          return rows
        }))
        await page.getByRole('menuitem', { name: 'Unarchive' }).waitFor()
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await page.keyboard.press('Escape')
        await row(archiveId).click()
        await dialog.getByRole('button', { name: 'Unarchive to “Photos”' }).click()
      }
      await row(extractedFileId).waitFor()
      await page.getByText('“Photos” is ready beside the archive.').waitFor()
      await page.screenshot({ path: resolve(artifacts, `after-unarchive-${width}.png`), animations: 'disabled' })
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=columns`)
      await row(folderId).click()
      await row(nestedId).click()
      await row(archiveId).waitFor()
      await row(extractedFolderId).waitFor()
      await row(archiveId).click()
      await dialog.getByRole('button', { name: 'Unarchive to “Photos”' }).click()
      await dialog.getByText('A folder called “Photos” already exists here.').waitFor()
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled.filter((call) => call.pathname !== '/api/site-agent/pilot'), [])
      console.log(`Archive Documents ${width}px: dialog and unarchive passed`)
    } catch (error) {
      await page.screenshot({ path: resolve(artifacts, `failure-${width}.png`), animations: 'disabled' })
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
    await page.screenshot({ path: resolve(artifacts, 'read-only-390.png'), animations: 'disabled' })
  } finally {
    await readOnly.close()
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
