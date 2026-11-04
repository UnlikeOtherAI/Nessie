import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installDocumentFixtures, spaceId, folderId, nestedId, plainId, projectId } from '../document-reader/fixtures.mjs'

const output = process.env.DOCUMENT_UPLOAD_EVIDENCE_DIR
assert.ok(output, 'Set DOCUMENT_UPLOAD_EVIDENCE_DIR outside the checkout')
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [390, 1280]) {
    for (const project of [false, true]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
      await installDocumentFixtures(context, { projectDocuments: true })
      const uploads = []
      await context.route('**/api/knowledge-base/spaces/*/files?*', async route => {
        uploads.push({ url: new URL(route.request().url()), body: route.request().postDataBuffer() })
        // Keep the selected file visible as a retryable failure without inventing a saved document.
        await route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
      })
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      const errors = []
      page.on('pageerror', error => errors.push(String(error)))
      page.on('requestfailed', request => console.error(request.url(), request.failure()))
      const base = project ? `/projects/${projectId}/docs/spaces/${spaceId}` : `/knowledge-base/spaces/${spaceId}`
      await page.goto(`${ADMIN_URL}${base}/items/${folderId}/${nestedId}?view=columns`, { timeout: 120_000 })
      const current = page.locator('[data-phone-navigation-layer="current"]')
      if (width === 390) {
        await current.locator('[data-finder-row]:visible').first().press('ArrowDown')
        await current.getByRole('button', { name: /^Back/ }).filter({ visible: true }).last().click()
        await page.waitForURL(`**/items/${folderId}?*`)
        await current.getByRole('button', { name: 'New', exact: true }).waitFor()
        await page.goto(`${ADMIN_URL}${base}/items/${folderId}/${nestedId}?view=columns`)
      }
      const create = current.getByRole('button', { name: 'New', exact: true })
      await create.click().catch(async error => {
        await page.screenshot({ animations: 'disabled', path: resolve(output, 'failure.png') })
        console.error(await page.locator('body').innerText(), errors)
        throw error
      })
      await page.screenshot({ animations: 'disabled', path: resolve(output, `upload-menu-${project ? 'project' : 'docs'}-${width}.png`) })
      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('menuitem', { name: 'Upload…', exact: true }).click()
      await (await chooser).setFiles({ name: 'mobile-note.txt', mimeType: 'text/plain', buffer: Buffer.from('Mobile upload proof') })
      await page.waitForResponse(response => response.url().includes(`/spaces/${spaceId}/files?`))
      assert.equal(uploads.length, 1)
      assert.equal(uploads[0].url.searchParams.get('parentPageId'), nestedId)
      assert.ok(uploads[0].body.includes(Buffer.from('Mobile upload proof')))
      await page.locator('[data-upload-state="failed"]:visible').last().waitFor()
      assert.deepEqual(errors, [])
      await context.close()
    }
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const { documentFixture } = await installDocumentFixtures(context)
    const page = await context.newPage()
    const base = `${ADMIN_URL}/knowledge-base/spaces/${spaceId}/items/${folderId}/${nestedId}`
    for (const kind of ['document', 'file']) {
      const target = documentFixture.listedPages.find(item => item.id === plainId)
      if (kind === 'file') {
        target.kind = 'file'
        target.title = 'Instructions.txt'
        target.latestVersion.attachmentId = plainId
        target.latestVersion.body = null
        await context.route('**/versions/*/download', route => route.fulfill({
          contentType: 'text/plain', body: 'Instructions for the team',
        }))
      }
      await page.goto(`${base}/${plainId}?view=columns`)
      const share = page.getByRole('button', { name: 'Share link with people who already have access', exact: true })
      await share.waitFor()
      await page.evaluate(() => {
        window.sharedLinks = []
        Object.defineProperty(navigator, 'share', { configurable: true,
          value: async data => { window.sharedLinks.push(data) } })
      })
      await share.click()
      await page.waitForFunction(() => window.sharedLinks.length === 1)
      const shared = await page.evaluate(() => window.sharedLinks[0])
      assert.equal(shared.title, target.title)
      assert.equal(shared.url, `${ADMIN_URL}/knowledge-base/spaces/${spaceId}?pageId=${plainId}`)
      await page.screenshot({ animations: 'disabled', path: resolve(output, `share-${kind}-${width}.png`) })
      await page.evaluate(() => {
        window.nativeShares = []
        window.__nessieNativeShell = { linkShare: true }
        window.ReactNativeWebView = { postMessage: value => {
          const message = JSON.parse(value)
          if (message.type !== 'nessie:share-link') return
          window.nativeShares.push(message)
          window.dispatchEvent(new CustomEvent('nessie:native-link-share-result', {
            detail: { id: message.id, outcome: 'opened' },
          }))
        } }
      })
      await share.click()
      await page.waitForFunction(() => window.nativeShares.length === 1)
      assert.equal(await page.evaluate(() => window.nativeShares[0].url), shared.url)
      await page.evaluate(() => { window.__nessieNativeShell.linkShare = false })
      await share.click()
      await page.getByRole('status').filter({ hasText: 'Update the Nessie app' }).waitFor()
      await page.evaluate(() => { delete window.ReactNativeWebView; delete window.__nessieNativeShell })
    }
    await context.close()
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
console.log('Folder upload destination and document link sharing passed at phone and desktop widths.')
