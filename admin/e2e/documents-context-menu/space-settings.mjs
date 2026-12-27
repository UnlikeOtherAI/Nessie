import assert from 'node:assert/strict'
import { KnowledgeDirectorySpaceSchema, KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import { folderId, installDocumentFixtures, nestedId, otherSpaceId, spaceId } from '../document-reader/fixtures.mjs'

/** Keep the personal folder open while changing another space from the tree.
 * The other space allows writing but does not grant access administration. */
export async function checkSpaceSettings(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  try {
    const { documentFixture } = await installDocumentFixtures(context)
    const target = documentFixture.otherSpace
    target.canManageAccess = false
    const patches = []
    await context.route('**/api/v1/knowledge/spaces/*', async route => {
      const request = route.request()
      if (request.method() !== 'PATCH') return route.fallback()
      const id = new URL(request.url()).pathname.split('/').at(-1)
      const body = request.postDataJSON()
      patches.push({ id, body })
      if (id !== otherSpaceId) return route.fulfill({ status: 403, json: { error: { code: 'POLICY_DENIED' } } })
      Object.assign(target, body)
      await route.fulfill({ json: { data: KnowledgeSpaceResponseSchema.parse(target) } })
    })
    const directory = `/api/v1/knowledge/directory/spaces/${otherSpaceId}`
    await context.route(`**${directory}`, route => route.fulfill({ json: {
      data: KnowledgeDirectorySpaceSchema.parse({ space: target, root: target, rootKind: 'shared' }),
    } }))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${origin}/knowledge-base/spaces/${spaceId}/items/${folderId}/${nestedId}?view=tree`)
    const tree = page.locator('[data-sidebar-menu="documents"]')
    const row = tree.locator(`[data-finder-tree-row][data-finder-row="${otherSpaceId}"]`)
    const dialog = page.getByRole('dialog', { name: 'Space settings', exact: true })
    const name = dialog.getByRole('textbox', { name: /^Name\s*\*$/ })
    const description = dialog.getByRole('textbox', { name: 'Description', exact: true })
    await tree.getByText('Markdown notes', { exact: true }).waitFor({ timeout: 90_000 })
    const location = page.url()
    const menuAction = async label => {
      await row.click({ button: 'right' })
      await page.getByRole('menuitem', { name: label, exact: true }).click()
      await name.waitFor()
      assert.equal(await name.inputValue(), 'Shared Documents')
      assert.equal(await dialog.getByText('Restrict editing', { exact: true }).count(), 0)
      assert.equal(await dialog.getByText('People with access', { exact: true }).count(), 0)
    }
    const close = async () => {
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(page.url(), location)
      await tree.getByText('Markdown notes', { exact: true }).waitFor()
    }
    await menuAction('Sharing & settings…')
    const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === directory)
    await description.fill('Travel policy')
    await description.blur()
    await refreshed
    await close()
    assert.deepEqual(patches, [{ id: otherSpaceId, body: { description: 'Travel policy' } }])

    await menuAction('Rename F2')
    assert.equal(await description.inputValue(), 'Travel policy')
    await name.and(dialog.locator(':focus')).waitFor()
    await close()
    assert.equal(patches.length, 1)
    await row.press('F2')
    await name.and(dialog.locator(':focus')).waitFor()
    await name.fill('Travel documents')
    await name.press('Enter')
    await row.getByText('Travel documents', { exact: true }).waitFor()
    await close()
    assert.deepEqual(patches, [
      { id: otherSpaceId, body: { description: 'Travel policy' } },
      { id: otherSpaceId, body: { name: 'Travel documents' } },
    ])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
