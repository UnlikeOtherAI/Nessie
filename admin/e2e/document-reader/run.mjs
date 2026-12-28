import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import {
  agentId, agentPageId, folderId, htmlId, installDocumentFixtures, markdown, nestedId,
  otherPageId, otherSpaceId, plainId, projectId, reportId, sharedDocId, sharedSpaceId, spaceId,
} from './fixtures.mjs'

const artifacts = process.env.NESSIE_DOCUMENT_READER_ARTIFACTS_DIR ?? resolve('e2e/screenshots/document-reader')
const widths = process.env.NESSIE_DOCUMENT_READER_WIDTHS?.split(',').map(Number) ?? [390, 1280]
assert.ok(widths.length > 0 && widths.every(width => [390, 1280].includes(width)), 'Select 390 or 1280px viewports')
await mkdir(artifacts, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of widths) {
    const context = await browser.newContext({ hasTouch: width < 1024, viewport: { width, height: 900 } })
    const fixture = await installDocumentFixtures(context, { includeShared: true })
    const page = await context.newPage()
    const errors = []
    const consoleErrors = []
    const folderReaderRequests = []
    page.on('request', request => {
      const { pathname, searchParams, search } = new URL(request.url())
      if ([folderId, nestedId].some(id =>
        pathname === `/api/v1/knowledge/pages/${id}`
        || pathname === `/api/v1/knowledge/pages/${id}/presence`
        || pathname === `/api/v1/knowledge/pages/${id}/live`
        || (pathname === '/api/v1/messaging/related' && searchParams.get('id') === id))) {
        folderReaderRequests.push(`${request.method()} ${pathname}${search}`)
      }
    })
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.setDefaultTimeout(30_000)
    const base = `/knowledge-base/spaces/${spaceId}`
    const path = `${base}/items/${folderId}/${nestedId}`
    const current = page.locator('[data-phone-navigation-layer="current"]')
    try {
      await page.goto(`${ADMIN_URL}${base}?pageId=${reportId}&view=tree`, { timeout: 120_000 })
      await current.getByTestId('research-report-reader').getByRole('heading', { name: 'Key takeaways' }).waitFor()
      await page.waitForURL(`**${path}/${reportId}?*`)
      await page.goto(`${ADMIN_URL}${base}?view=tree`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
      await current.locator(`[data-finder-row="${folderId}"]`).first().click()
      await page.waitForURL(`**/items/${folderId}?*`)
      await current.locator(`[data-finder-row="${nestedId}"]`).first().click()
      await page.waitForURL(`**${path}?*`)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await current.locator(`[data-finder-row="${reportId}"]`).first().click()
      await page.waitForURL(`**${path}/${reportId}?*`)
      const reader = current.getByTestId('research-report-reader')
      await reader.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      await reader.getByRole('cell', { name: 'Equipment room' }).waitFor()
      assert.equal(await reader.getByRole('button', { name: 'Source 99' }).count(), 0)
      const passage = reader.locator('[data-report-passage]').filter({ hasText: 'Outsourcing' })
      const citation = passage.getByRole('button', { name: 'Source 12', exact: true })
      const box = await citation.boundingBox()
      assert.ok(box && box.width > 0 && box.height > 0, 'Citation button has a real interaction box')
      if (width < 1024) {
        assert.ok(box.width >= 44 && box.height >= 44, 'Phone citation is a touch target')
        await citation.tap()
      } else await citation.click()
      const sources = width < 1024
        ? page.getByRole('dialog', { name: 'Sources', exact: true })
        : reader.getByRole('complementary', { name: 'Sources', exact: true })
      await sources.waitFor()
      const pinned = sources.getByTestId('report-sources')
      await pinned.getByRole('button', { name: 'Unpin sources', exact: true }).waitFor()
      await pinned.getByText('[12] Laundry operations guide', { exact: true }).waitFor()
      assert.equal(await pinned.getByRole('link').count(), 1, 'Pinning 12 excludes the adjacent citation 18')
      const url = 'https://example.com/laundry'
      const sourceLink = pinned.getByRole('link', { name: url, exact: true })
      assert.equal(await sourceLink.getAttribute('href'), url)
      await sourceLink.click({ trial: true })
      const sourceBox = await sourceLink.boundingBox()
      assert.ok(sourceBox && sourceBox.y >= 0 && sourceBox.y + sourceBox.height <= 900
        && sourceBox.x >= 0 && sourceBox.x + sourceBox.width <= width, 'Source link is within the viewport')
      await page.screenshot({ animations: 'disabled', path: resolve(artifacts, `report-sources-${width}.png`), fullPage: true })
      if (width < 1024) {
        await sources.getByRole('button', { name: 'Close', exact: true }).tap()
        await sources.waitFor({ state: 'hidden' })
      }
      const finalReference = reader.locator('.admin-message-markdown')
        .getByRole('link', { name: 'https://example.org/hotel', exact: true })
      await finalReference.scrollIntoViewIfNeeded()
      await finalReference.click({ trial: true })
      await page.screenshot({ animations: 'disabled', path: resolve(artifacts, `final-reference-${width}.png`), fullPage: true })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await reader.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      await page.goBack()
      await page.waitForURL(`**${path}?*`)
      assert.equal(await current.getByTestId('research-report-reader').count(), 0)
      await page.goForward()
      await reader.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      if (width < 1024) await current.getByRole('button', { name: 'Back to folder', exact: true }).click()
      else await current.getByRole('navigation', { name: 'Page breadcrumbs' }).getByRole('button', { name: 'Laundry', exact: true }).click()
      await page.waitForURL(`**${path}?*`)
      await current.locator(`[data-finder-row="${reportId}"]`).first().waitFor()
      assert.deepEqual(folderReaderRequests, [], 'Returning to Laundry must never open a reader for a folder')
      await page.goBack()
      assert.equal(await current.getByTestId('research-report-reader').count(), 0)
      assert.ok(!page.url().includes(reportId), 'Back after closing must not reopen the document')
      await page.goto(`${ADMIN_URL}${path}/${plainId}?view=tree`)
      await current.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      await current.getByRole('cell', { name: 'Equipment room' }).waitFor()
      assert.equal(await current.getByTestId('research-report-reader').count(), 0)
      await page.screenshot({ path: resolve(artifacts, `markdown-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Edit document', exact: true }).click()
      assert.equal(await page.getByRole('textbox', { name: 'Markdown source' }).inputValue(), markdown)
      await page.getByRole('button', { name: 'Done', exact: true }).click()
      await page.goto(`${ADMIN_URL}${path}/${htmlId}?view=tree`)
      await current.getByRole('heading', { name: 'Rich text section' }).waitFor()
      assert.equal(await current.getByTestId('research-report-reader').count(), 0)
      await page.goto(`${ADMIN_URL}${base}?folder=${nestedId}&view=tree`)
      await page.waitForURL(`**${path}?*`)
      await current.locator(`[data-finder-row="${reportId}"]`).first().waitFor()
      const projectPath = `/projects/${projectId}/docs/spaces/${spaceId}/items/${folderId}/${nestedId}/${reportId}`
      await page.goto(`${ADMIN_URL}${projectPath}`)
      await reader.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await reader.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      assert.equal(new URL(page.url()).pathname, projectPath)
      const agentPath = `/knowledge-base/agents/${agentId}/items/${agentPageId}`
      await page.goto(`${ADMIN_URL}${agentPath}`)
      await current.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await current.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      assert.equal(new URL(page.url()).pathname, agentPath)
      const otherPath = `/knowledge-base/spaces/${otherSpaceId}/items/${otherPageId}`
      await page.goto(`${ADMIN_URL}${base}/items/${folderId}/${nestedId}/${reportId}`)
      await reader.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      if (width >= 1024) {
        await current.getByRole('navigation', { name: 'Page breadcrumbs' }).getByRole('button', { name: 'My Documents', exact: true }).click()
        await current.locator(`[data-finder-row="${otherSpaceId}"]`).first().click()
        await current.locator(`[data-finder-row="${otherPageId}"]`).first().click()
        await page.waitForURL(`**${otherPath}`)
      } else await page.goto(`${ADMIN_URL}${otherPath}`)
      await current.getByRole('heading', { level: 1, name: 'Other space notes', exact: true }).waitFor()
      await current.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      assert.equal(await current.getByTestId('research-report-reader').count(), 0)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await current.getByRole('heading', { level: 1, name: 'Other space notes', exact: true }).waitFor()
      assert.equal(new URL(page.url()).pathname, otherPath)
      // An existing root query link from another document must survive the
      // shared intent strip, not merely select its owning home without a reader.
      await current.getByRole('link', { name: 'Open saved report', exact: true }).click()
      await page.waitForURL(url => url.pathname === `${path}/${reportId}`)
      await reader.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      assert.equal(context.pages().length, 1)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await reader.getByRole('cell', { name: 'Equipment room' }).waitFor()
      await page.screenshot({ path: resolve(artifacts, `saved-query-link-${width}.png`), fullPage: true })

      const ownerSpaceReads = []
      page.on('request', request => {
        const path = new URL(request.url()).pathname
        if (path.startsWith(`/api/v1/knowledge/spaces/${sharedSpaceId}`)) ownerSpaceReads.push(path)
      })
      await page.goto(`${ADMIN_URL}/knowledge-base/shared-with-me?view=columns`)
      await current.locator(`[data-finder-row="${sharedDocId}"]`).first().click()
      await current.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      const sharedPath = `/knowledge-base/spaces/${sharedSpaceId}/items/${sharedDocId}`
      assert.equal(new URL(page.url()).pathname, sharedPath)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await current.getByRole('heading', { name: 'Key takeaways' }).waitFor()
      assert.equal(await current.getByRole('button', { name: 'Edit document' }).count(), 0)
      await current.getByRole('navigation', { name: 'Page breadcrumbs' })
        .getByRole('button', { name: 'Shared with me', exact: true }).click()
      await page.waitForURL(url => url.pathname === '/knowledge-base/shared-with-me')
      assert.deepEqual(ownerSpaceReads, [])
      assert.deepEqual(errors, [])
      assert.deepEqual(consoleErrors, [])
      assert.deepEqual(fixture.unhandled, [])
      const reads = fixture.documentFixture.readerReads
      if (width >= 1024) assert.ok(reads.deepTestProjects > 0, 'the project sidebar loaded DeepTest projects')
      assert.ok(reads.mandatory > 0, 'the signed-in shell checked required apps')
      assert.ok(reads.timeZone > 0, 'the reader loaded the user’s chosen zone for the selected team')
      assert.ok(reads.ticketDocuments.has(plainId), 'the Markdown document checked its own linked tickets')
      assert.equal(fixture.calls.some(call => call.pathname === '/api/v1/workflows/settings/scoped/clock.timeZone'),
        false, 'opening a document cannot replace a chosen time zone')
      console.log(`Document reader ${width}px passed: hierarchy, reload, Back/Forward, Markdown, citations, saved links, and view-only sharing without private folder reads.`)
    } catch (error) {
      await page.screenshot({ path: resolve(artifacts, `failure-${width}.png`), fullPage: true })
      console.error('Reader sources', await page.getByTestId('report-sources').evaluateAll(panels => panels.map(panel => ({
        container: panel.closest('[role="dialog"], aside')?.localName,
        covered: Boolean(panel.closest('[hidden], [inert], [aria-hidden="true"]')),
        labels: [...panel.querySelectorAll('p')].map(item => item.textContent),
        links: [...panel.querySelectorAll('a')].map(link => {
          const { x, y, width, height } = link.getBoundingClientRect()
          const hit = document.elementFromPoint(x + width / 2, y + height / 2)
          return { href: link.getAttribute('href'), x, y, width, height, hit: hit?.localName, reachable: link.contains(hit) }
        }),
      }))))
      console.error(await page.locator('button:visible').evaluateAll((buttons) => buttons.map((button) => ({
        name: button.getAttribute('aria-label') ?? button.textContent?.trim(),
        action: button.getAttribute('data-page-header-action'),
      }))))
      console.error(await page.locator('[data-phone-navigation-route]').evaluateAll((layers) => layers.map((layer) => ({
        route: layer.getAttribute('data-phone-navigation-route'),
        path: layer.getAttribute('data-phone-navigation-pathname'),
        state: layer.getAttribute('data-phone-navigation-layer'),
        headings: [...layer.querySelectorAll('h1,h2')].map((heading) => heading.textContent),
      }))))
      console.error({ errors, consoleErrors, unhandled: fixture.unhandled, url: page.url() })
      throw error
    } finally { await context.close() }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
