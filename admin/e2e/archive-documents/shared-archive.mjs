import assert from 'node:assert/strict'
import { installDocumentFixtures, sharedDocId, sharedSpaceId } from '../document-reader/fixtures.mjs'

/** The shared row names a file, not its version. A failed lookup must not read its private folder. */
export async function checkSharedArchive(browser, origin, width) {
  const phone = width === 390
  const context = await browser.newContext({ hasTouch: phone, isMobile: phone, viewport: { width, height: 900 } })
  try {
    const fixture = await installDocumentFixtures(context, { includeShared: true })
    const { received } = fixture.documentFixture
    const file = { kind: 'file', title: 'Received evidence.zip' }
    const version = '00000000-0000-4000-8000-000000000108'
    Object.assign(received.row, file, { mime: 'application/zip', sizeBytes: '4096' })
    Object.assign(received.page, file)
    Object.assign(received.page.latestVersion, { id: version, body: null, attachmentId: version, draftRevision: 7 })
    const path = `/api/v1/knowledge/pages/${sharedDocId}`
    const listing = `${path}/versions/${version}/archive`
    const blocked = []
    const reads = []
    const errors = []
    let recovering = false
    await context.route('**/api/v1/knowledge/**', async route => {
      const request = route.request()
      const { pathname, search, searchParams } = new URL(request.url())
      const data = value => route.fulfill({ json: { data: value } })
      if (pathname.startsWith(`/api/v1/knowledge/spaces/${sharedSpaceId}`)
        || (pathname.startsWith(path) && request.method() !== 'GET')) {
        blocked.push(`${request.method()} ${pathname}`)
        return route.fulfill({ status: 403 })
      }
      if (pathname === path && !search) {
        if (recovering) {
          reads.push('file')
          return data(received.page)
        }
        // Both a refused GET and a page with no saved version used to spin forever.
        if (phone) return data({ ...received.page, latestVersion: null })
        return route.fulfill({ status: 503, json: { error: { code: 'TEMPORARY', message: 'Try again' } } })
      }
      if (pathname === listing && search === '?draftRevision=7') {
        reads.push('archive')
        return data({ tooLarge: false, entries: [
          { name: 'receipt.txt', size: 5, compressedSize: 5, isDirectory: false, isText: true },
        ] })
      }
      if (pathname === `${listing}/entry` && searchParams.size === 2
        && searchParams.get('path') === 'receipt.txt' && searchParams.get('draftRevision') === '7') {
        reads.push('receipt')
        return data({ text: 'saved', truncated: false })
      }
      return route.fallback()
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${origin}/knowledge-base/shared-with-me?view=columns`)
    const row = page.locator(`[data-finder-variant="virtual"][data-finder-row="${sharedDocId}"]`)
    await row.waitFor({ timeout: 90_000 })
    const address = page.url()
    if (phone) await row.tap()
    else await row.click()
    const dialog = page.getByRole('dialog', { name: file.title, exact: true })
    await dialog.getByText('Couldn’t load this page.', { exact: false }).waitFor()
    assert.deepEqual(reads, [])
    assert.equal(await dialog.getByRole('button', { name: /Unarchive/ }).count(), 0)
    recovering = true
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
    await dialog.getByRole('button', { name: 'Preview receipt.txt', exact: true }).click()
    await dialog.getByText('saved', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: /Unarchive/ }).count(), 0)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(page.url(), address)
    assert.deepEqual(reads, ['file', 'archive', 'receipt'])
    assert.deepEqual(blocked, [])
    assert.deepEqual(errors, [])
    assert.deepEqual(fixture.unhandled, [])
  } finally {
    await context.close()
  }
}
