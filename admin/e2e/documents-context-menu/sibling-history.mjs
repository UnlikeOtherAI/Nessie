import assert from 'node:assert/strict'
import { folderId, htmlId, installDocumentFixtures, nestedId, plainId, spaceId } from '../document-reader/fixtures.mjs'

export async function checkSiblingHistory(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  try {
    const fixture = await installDocumentFixtures(context)
    const sibling = fixture.documentFixture.listedPages.find(item => item.id === htmlId)
    const path = `/api/v1/knowledge/pages/${htmlId}`
    let refuse = true
    let versions = 0
    await context.route(`**${path}`, route => {
      assert.equal(route.request().method(), 'GET')
      return refuse
        ? route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
        : route.fallback()
    })
    await context.route(`**${path}/versions`, route => {
      assert.equal(route.request().method(), 'GET')
      versions++
      return route.fulfill({ json: { data: [{ ...sibling.latestVersion, changeComment: 'Rich text draft' }] } })
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${origin}/knowledge-base/spaces/${spaceId}/items/${folderId}/${nestedId}/${plainId}?view=tree`)
    const reader = page.locator('[data-phone-navigation-layer="current"] .kb-document-title')
    await page.getByRole('cell', { name: 'Equipment room' }).waitFor({ timeout: 90_000 })
    const address = page.url()
    const row = page.locator(`[data-sidebar-menu="documents"] [data-finder-row="${htmlId}"]`)
    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Version history', exact: true }).click()
    const history = page.getByRole('dialog', { name: 'Version history', exact: true })
    const retry = history.getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    assert.equal(versions, 0, 'a listing cannot supply the current side of a comparison')
    assert.equal(await history.getByRole('button', { name: 'Restore as new version' }).count(), 0)
    assert.equal(await reader.textContent(), 'Markdown notes')
    refuse = false
    await retry.click()
    await history.getByText('Rich text draft', { exact: true }).waitFor()
    assert.equal(versions, 1)
    assert.equal(await reader.textContent(), 'Markdown notes')
    assert.equal(page.url(), address)
    await page.keyboard.press('Escape')
    await history.waitFor({ state: 'hidden' })
    await page.getByRole('cell', { name: 'Equipment room' }).waitFor()
    assert.equal(page.url(), address)
    const reads = fixture.documentFixture.readerReads.ticketDocuments
    assert.ok(reads.has(plainId))
    assert.equal(reads.has(htmlId), false, 'opening history must never mount a reader for its target')
    assert.deepEqual(fixture.unhandled, [])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
