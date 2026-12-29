import assert from 'node:assert/strict'
import { folderId, installDocumentFixtures, nestedId, spaceId } from '../document-reader/fixtures.mjs'

/** Exercise the rename mutation, its optimistic Finder row and the real
 * directory read that follows both successful and refused attempts. */
export async function checkFolderSettings(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  let release
  const held = new Promise(resolve => { release = resolve })
  try {
    const { documentFixture } = await installDocumentFixtures(context)
    const target = documentFixture.listedPages.find(item => item.id === nestedId)
    const writes = []
    await context.route(`**/api/v1/knowledge/pages/${nestedId}`, async route => {
      const request = route.request()
      if (request.method() !== 'PATCH') return route.fallback()
      const body = request.postDataJSON()
      writes.push({ body, revision: request.headers()['if-match'] })
      if (writes.length === 1) {
        return route.fulfill({ status: 503, json: { error: { code: 'FAILED', message: 'Folder unavailable' } } })
      }
      if (writes.length === 2) await held
      target.title = body.title
      target.revision++
      await route.fulfill({ json: { data: target } })
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${origin}/knowledge-base/spaces/${spaceId}/items/${folderId}/${nestedId}?view=tree`)
    const tree = page.locator('[data-sidebar-menu="documents"]')
    await tree.getByText('Markdown notes', { exact: true }).waitFor({ timeout: 90_000 })
    const settings = page.locator('[data-page-header-action="sharing-settings"]:visible')
    const dialog = page.getByRole('dialog', { name: 'Folder settings', exact: true })
    const name = dialog.getByRole('textbox', { name: /^Name\s*\*$/ })
    const retry = dialog.getByRole('button', { name: 'Retry', exact: true })
    const refreshed = () => page.waitForResponse(response =>
      new URL(response.url()).pathname === `/api/v1/knowledge/directory/pages/${nestedId}`)
    await settings.click()
    assert.equal(await name.inputValue(), 'Laundry')
    const first = { body: { title: 'Invoices' }, revision: '0' }
    const rollback = refreshed()
    await name.fill(first.body.title)
    await name.press('Enter')
    await name.blur()
    await rollback
    await retry.waitFor()
    assert.deepEqual(writes, [first])
    assert.equal(await name.inputValue(), first.body.title)
    assert.equal(target.title, 'Laundry')

    const accepted = refreshed()
    const retryRequest = page.waitForRequest(request => request.method() === 'PATCH'
      && new URL(request.url()).pathname === `/api/v1/knowledge/pages/${nestedId}`)
    await retry.click()
    await retryRequest
    await name.fill('Hotel invoices')
    release()
    await accepted
    await dialog.getByText('Saved', { exact: true }).waitFor()
    assert.equal(target.title, first.body.title)
    assert.deepEqual(writes, [first, first])
    assert.equal(await name.inputValue(), 'Hotel invoices', 'a late revision cannot erase newer typing')
    const latest = refreshed()
    await name.press('Enter')
    await name.blur()
    await latest
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await tree.getByText('Hotel invoices', { exact: true }).waitFor()
    await settings.click()
    assert.equal(await name.inputValue(), 'Hotel invoices')
    assert.deepEqual(writes, [first, first, { body: { title: 'Hotel invoices' }, revision: '1' }])
    assert.deepEqual(errors, [])
  } finally {
    release()
    await context.close()
  }
}
