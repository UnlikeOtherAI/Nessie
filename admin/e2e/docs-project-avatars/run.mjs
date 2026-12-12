import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installDocumentFixtures } from '../document-reader/fixtures.mjs'

const output = process.env.DOCS_AVATARS_EVIDENCE_DIR
if (!output) throw new Error('Set DOCS_AVATARS_EVIDENCE_DIR outside the checkout')
await mkdir(output, { recursive: true })
const attachmentId = '99000000-0000-4000-8000-000000000001'
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const width of [1280, 390]) {
    for (const view of ['tree', 'columns']) {
      for (const identity of ['emoji', 'image', 'folder']) {
        const context = await browser.newContext({ viewport: { width, height: 900 } })
        const { documentFixture } = await installDocumentFixtures(context, { projectDocuments: true })
        Object.assign(documentFixture.visibleSpace, {
          projectAvatarEmoji: identity === 'folder' ? null : '🧠',
          projectAvatarAttachmentId: identity === 'image' ? attachmentId : null,
        })
        let imageReads = 0
        await context.route(`**/api/attachments/${attachmentId}`, route => {
          imageReads++
          return route.fulfill({ contentType: 'image/svg+xml', body:
            '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#2563eb"/><circle cx="16" cy="16" r="8" fill="white"/></svg>' })
        })
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', error => errors.push(String(error)))
        await page.goto(`${ADMIN_URL}/knowledge-base?view=${view}`)
        const row = page.locator(view === 'tree' && width >= 1024
          ? '#finder-projects [data-menu-part="link"]' : '[role="option"]')
          .filter({ hasText: 'Hotel operations' }).first()
        await row.waitFor({ state: 'visible', timeout: 60_000 })
        if (identity === 'image') {
          await row.locator('img').waitFor({ state: 'visible' })
          await page.waitForFunction(() => [...document.querySelectorAll('img[src^="blob:"]')]
            .some(img => img.complete && img.naturalWidth > 0))
          assert.equal(imageReads, 1)
        } else if (identity === 'emoji') {
          assert.ok((await row.textContent()).includes('🧠'))
        } else {
          assert.equal(await row.locator('img').count(), 0)
          assert.ok(!(await row.textContent()).includes('🧠'))
          assert.ok(await row.locator('svg').count() > 0)
        }
        await page.screenshot({ path: resolve(output, `${width}-${view}-${identity}.png`), animations: 'disabled' })
        assert.deepEqual(errors, [])
        console.log(`PASS ${width} ${view} ${identity}`)
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
  await stopProcess(server)
}
