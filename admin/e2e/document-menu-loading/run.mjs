import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import {
  folderId, installDocumentFixtures, nestedId, otherPageId, otherSpaceId,
  projectId, reportId, spaceId,
} from '../document-reader/fixtures.mjs'

// Real app, shared Finder/Project Docs and document reader. Only the HTTP
// transport is synthetic. PostgreSQL/disclosure proofs live in the Turbo gate.
const artifacts = resolve(process.env.NESSIE_DOCUMENT_MENU_ARTIFACTS_DIR
  ?? 'e2e/screenshots/document-menu-loading')
await mkdir(artifacts, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
const results = []
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width < 1024, viewport: { width, height: 900 } })
    const fixture = await installDocumentFixtures(context)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const reads = []
    let release
    let held = new Promise(resolve => { release = resolve })
    let holdSpace = spaceId
    let refuse = false
    let empty = false
    await context.route('**/api/knowledge-base/spaces/*/page-summaries', async route => {
      const path = new URL(route.request().url()).pathname
      reads.push(path)
      if (path === `/api/knowledge-base/spaces/${holdSpace}/page-summaries`) await held
      if (refuse) return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Temporarily unavailable' } } })
      if (empty) return route.fulfill({ status: 200, json: { data: [] } })
      return route.fallback()
    })
    const current = page.locator('[data-phone-navigation-layer="current"]')
    const row = id => current.locator(`[data-finder-row="${id}"]`).first()
    const capture = name => page.screenshot({ path: resolve(artifacts, `${name}-${width}.png`), fullPage: true,
      animations: 'disabled' })
    try {
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=tree`, { waitUntil: 'domcontentloaded' })
      await current.getByRole('status', { name: /Loading(?: documents)?…/ }).first().waitFor()
      assert.equal(await row(folderId).count(), 0, 'cold tree has no fabricated rows')
      if (width >= 1024) {
        assert.match(await current.locator('[data-finder-status-bar]').innerText(), /Loading documents…/)
        assert.doesNotMatch(await current.locator('[data-finder-status-bar]').innerText(), /0 items/)
      }
      await capture('cold-loading')
      release()
      await row(folderId).waitFor()
      await capture('finder-ready')
      await row(folderId).click()
      await row(nestedId).click()
      await row(reportId).click()
      await current.getByTestId('research-report-reader').getByRole('heading', { name: 'Key takeaways' }).waitFor()
      await capture('document-open')

      // A cold destination must not render another space's retained rows.
      // The provider UI regression separately drives an in-place space switch.
      holdSpace = otherSpaceId
      held = new Promise(resolve => { release = resolve })
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${otherSpaceId}?view=tree`, { waitUntil: 'domcontentloaded' })
      await current.getByRole('status', { name: /Loading(?: documents)?…/ }).first().waitFor()
      assert.equal(await row(folderId).count(), 0, 'destination has no previous-space rows')
      await capture('destination-loading')
      release()
      await row(otherPageId).waitFor()
      await capture('destination-ready')

      // Same Finder and full reader, entered through the project's Docs tab.
      await page.goto(`${ADMIN_URL}/projects/${projectId}/docs/spaces/${spaceId}/items/${folderId}/${nestedId}/${reportId}`)
      await current.getByTestId('research-report-reader').getByRole('cell', { name: 'Equipment room' }).waitFor()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await current.getByTestId('research-report-reader').getByRole('heading', { name: 'Key takeaways' }).waitFor()
      await capture('project-docs-detail')

      refuse = true
      holdSpace = null
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=tree`, { waitUntil: 'domcontentloaded' })
      await current.getByRole('button', { name: 'Retry', exact: true }).first().waitFor()
      if (width >= 1024) {
        assert.match(await current.locator('[data-finder-status-bar]').innerText(), /load your documents/)
        assert.doesNotMatch(await current.locator('[data-finder-status-bar]').innerText(), /0 items/)
      }
      await capture('error-retry')
      refuse = false
      await current.getByRole('button', { name: 'Retry', exact: true }).first().click()
      await row(folderId).waitFor()
      await capture('retry-ready')
      empty = true
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=tree`, { waitUntil: 'domcontentloaded' })
      if (width >= 1024) {
        await current.locator('[data-finder-status-bar]').getByText('0 items', { exact: true }).waitFor()
        await current.getByText('Nothing here yet.', { exact: true }).waitFor()
        assert.equal(await current.getByText('Select a document from the tree to read it here.').count(), 0)
      } else await current.getByText('Nothing here yet. Use New to add a document.', { exact: true }).waitFor()
      await capture('successful-empty')
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled, [])
      results.push({ width, reads, passed: true })
      console.log(`Documents loading ${width}px passed: cold pending, safe destination, body opening, Project Docs reload, retry.`)
    } catch (error) {
      await capture('failure')
      console.error({ errors, unhandled: fixture.unhandled, url: page.url() })
      throw error
    } finally {
      release()
      await context.close()
    }
  }
  await writeFile(resolve(artifacts, 'journey.json'), `${JSON.stringify(results, null, 2)}\n`)
} finally {
  await browser?.close()
  await stopProcess(server)
}
