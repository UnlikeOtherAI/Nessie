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
    let refuseAccess = false
    await context.route('**/api/v1/knowledge/spaces/*', async route => {
      const request = route.request()
      if (request.method() !== 'PATCH') return route.fallback()
      const id = new URL(request.url()).pathname.split('/').at(-1)
      const body = request.postDataJSON()
      patches.push({ id, body })
      if (id !== otherSpaceId) return route.fulfill({ status: 403, json: { error: { code: 'POLICY_DENIED' } } })
      if (refuseAccess) {
        refuseAccess = false
        return route.fulfill({ status: 503, json: { error: { code: 'FAILED', message: 'Settings unavailable' } } })
      }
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

    // With access administration, a successful retry must change the visible
    // controls in this open dialog as well as the next one.
    target.canManageAccess = true
    let refusePeople = true
    await context.route('**/api/v1/identity/users', route => refusePeople
      ? route.fulfill({ status: 503, json: { error: { code: 'FAILED', message: 'Directory unavailable' } } })
      : route.fulfill({ json: { data: [{ id: target.createdBy, displayName: 'Alex Example' }] } }))
    await page.reload()
    const team = dialog.getByRole('radio', { name: /^Team / })
    const restricted = dialog.getByRole('switch', { name: 'Restrict editing', exact: true })
    const retry = dialog.getByRole('alert').getByRole('button', { name: 'Retry', exact: true })
    const openAccess = async () => {
      await row.getByText('Travel documents', { exact: true }).waitFor({ timeout: 90_000 })
      await row.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Sharing & settings…', exact: true }).click()
      await restricted.waitFor()
      assert.equal(await name.inputValue(), 'Travel documents')
    }
    await openAccess()
    const reloadPeople = dialog.getByRole('button', { name: 'Reload people', exact: true })
    await reloadPeople.waitFor()
    assert.equal(await dialog.getByText('No people available.', { exact: true }).count(), 0)
    const me = dialog.getByRole('checkbox', { name: 'Alex Example', exact: true })
    assert.equal(await me.count(), 0)
    refusePeople = false
    await reloadPeople.click()
    await me.waitFor()
    assert.equal(await me.isChecked(), false)
    assert.equal(patches.length, 2, 'reloading the directory cannot grant access')
    const tryAccess = async (control, body) => {
      const before = patches.length
      assert.equal(await control.isChecked(), false)
      refuseAccess = true
      await control.click()
      await retry.waitFor()
      assert.equal(await control.isChecked(), false, 'refusal rolls the choice back')
      assert.deepEqual(patches.slice(before), [{ id: otherSpaceId, body }])
      const refresh = page.waitForResponse(response => new URL(response.url()).pathname === directory)
      await retry.click()
      await refresh
      await retry.waitFor({ state: 'hidden' })
      assert.equal(await control.isChecked(), true, 'the accepted access change stays visible after Retry')
      assert.deepEqual(patches.slice(before), [{ id: otherSpaceId, body }, { id: otherSpaceId, body }])
    }
    await tryAccess(team, { visibility: 'team' })
    await tryAccess(restricted, { memberUserIds: [target.createdBy], writeRestricted: true })
    assert.equal(await team.isChecked(), true)
    assert.equal(await me.isChecked(), true)
    await close()
    await openAccess()
    assert.equal(await team.isChecked(), true)
    assert.equal(await restricted.isChecked(), true)
    assert.equal(await me.isChecked(), true)
    assert.equal(patches.length, 6)
    await close()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
