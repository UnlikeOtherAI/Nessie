import assert from 'node:assert/strict'
import { KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import { folderId, installDocumentFixtures, nestedId, otherSpaceId, spaceId } from '../document-reader/fixtures.mjs'

/** A shared root and a folder page have different consequences and APIs.
 * All deletes are intercepted, including any request to the wrong resource. */
export async function checkSpaceDeletion(browser, origin, selected) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  let release
  const pending = new Promise(resolve => { release = resolve })
  try {
    const { documentFixture } = await installDocumentFixtures(context)
    const target = documentFixture.otherSpace
    const endpoint = `/api/v1/knowledge/spaces/${otherSpaceId}`
    const deletes = []
    await context.route('**/api/v1/knowledge/**', async route => {
      const request = route.request()
      if (request.method() !== 'DELETE') return route.fallback()
      const path = new URL(request.url()).pathname
      deletes.push(path)
      if (!selected && deletes.length === 1) await pending
      if (path !== endpoint || (!selected && deletes.length === 1)) {
        return route.fulfill({ status: 409, json: { error: { code: 'KNOWLEDGE_CONFLICT', message: 'Try again' } } })
      }
      target.deletedAt = new Date().toISOString()
      await route.fulfill({ json: { data: KnowledgeSpaceResponseSchema.parse(target) } })
    })
    const errors = []
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(String(error)))
    const path = selected ? otherSpaceId : `${spaceId}/items/${folderId}/${nestedId}`
    await page.goto(`${origin}/knowledge-base/spaces/${path}?view=tree`)
    const tree = page.locator('[data-sidebar-menu="documents"]')
    const row = tree.locator(`[data-finder-tree-row][data-finder-row="${otherSpaceId}"]`)
    const marker = tree.getByText(selected ? 'Other space notes' : 'Markdown notes', { exact: true })
    await marker.waitFor({ timeout: 90_000 })
    const initial = page.url()
    const dialog = page.getByRole('dialog', { name: 'Delete the shared folder “Shared Documents”?', exact: true })
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
    const confirm = dialog.getByRole('button', { name: 'Delete folder', exact: true })
    const ask = async () => {
      await row.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
      await dialog.getByText('The folder and everything in it will disappear from Documents for everyone who had access.',
        { exact: true }).waitFor()
      await cancel.and(dialog.locator(':focus')).waitFor()
    }
    await ask()
    await cancel.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(deletes, [])
    assert.equal(page.url(), initial)
    await ask()
    if (!selected) {
      const submitted = page.waitForRequest(request =>
        request.method() === 'DELETE' && new URL(request.url()).pathname === endpoint)
      await confirm.click()
      await submitted
      assert.equal(await confirm.isDisabled(), true)
      assert.equal(await cancel.isDisabled(), true)
      await page.keyboard.press('Escape')
      assert.equal(await dialog.isVisible(), true)
      release()
      const error = dialog.getByRole('alert')
      await error.waitFor()
      assert.equal(await error.innerText(), 'Couldn’t delete that. Please try again.')
      assert.equal(await row.isVisible(), true)
      assert.equal(page.url(), initial)
      assert.deepEqual(deletes, [endpoint])
    }
    await confirm.click()
    await dialog.waitFor({ state: 'hidden' })
    await row.waitFor({ state: 'detached' })
    if (selected) {
      await page.waitForURL(url => url.pathname === '/knowledge-base' && url.searchParams.get('view') === 'tree')
      await marker.waitFor({ state: 'hidden' })
    } else {
      assert.equal(page.url(), initial)
      await marker.waitFor()
    }
    await tree.locator(`[data-finder-tree-row][data-finder-row="${spaceId}"]`).waitFor()
    assert.deepEqual(deletes, selected ? [endpoint] : [endpoint, endpoint])
    assert.deepEqual(errors, [])
  } finally {
    release()
    await context.close()
  }
}
