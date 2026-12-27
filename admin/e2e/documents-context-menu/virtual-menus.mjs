import assert from 'node:assert/strict'
import {
  installDocumentFixtures, nestedId, plainId, projectId, sharedDocId, sharedSpaceId, spaceId,
} from '../document-reader/fixtures.mjs'

const api = '/api/v1/knowledge'
const remove = 'Remove from Shared with me'
const named = (scope, role, name) => scope.getByRole(role, { name, exact: true })

/** A direct grant has no readable parent and grants no access to the owner's
 * other pages. Use the regular tree on desktop and the phone column. */
export async function checkReceivedMenu(browser, origin, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
  try {
    const { documentFixture } = await installDocumentFixtures(context, { includeShared: true })
    const { received, visibleSpace } = documentFixture
    const editable = width === 1280
    if (editable) received.row.access = 'edit'
    const base = `${api}/pages/${sharedDocId}`
    const leave = `${base}/shares/${visibleSpace.ownerUserId}`
    const writes = []
    const privateReads = []
    const errors = []
    let refuse = true
    await context.route('**/api/v1/knowledge/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const method = request.method()
      const data = body => route.fulfill({ json: { data: body } })
      if (method === 'GET') {
        if (path.startsWith(`${api}/spaces/${sharedSpaceId}`) || path === `${base}/shares`) privateReads.push(path)
        if (path === `${base}/public-link`) return data({ link: null, canManage: false, blockedBy: null })
        if (path === `${base}/versions`) {
          return data([{ ...received.page.latestVersion, changeComment: 'Received draft' }])
        }
        return route.fallback()
      }
      if (method === 'PATCH' && path === base && editable) {
        const body = request.postDataJSON()
        writes.push({ method, path, body, revision: request.headers()['if-match'] })
        received.row.title = body.title
        received.page.title = body.title
        received.page.revision++
        return data(received.page)
      }
      writes.push({ method, path })
      if (method === 'DELETE' && path === leave && !refuse) {
        received.active = false
        return route.fulfill({ status: 204 })
      }
      return route.fulfill({ status: 409, json: { error: { code: 'KNOWLEDGE_CONFLICT', message: 'Try again' } } })
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${origin}/knowledge-base/shared-with-me?view=${editable ? 'tree' : 'columns'}`)
    const row = page.locator(`[data-finder-variant="virtual"][data-finder-row="${sharedDocId}"]`)
    await row.waitFor({ timeout: 90_000 })
    const initial = page.url()
    const ask = async () => {
      await row.click({ button: 'right' })
      const menu = named(page, 'menu', `Actions for ${received.row.title}`)
      await named(menu, 'menuitem', remove).waitFor()
      assert.equal(await menu.getByRole('menuitem', { name: /Delete|Move to|Publish|Show in folder/ }).count(), 0)
      assert.equal(await menu.getByRole('menuitem', { name: /^Rename/ }).count(), editable ? 1 : 0)
      return menu
    }
    await named(await ask(), 'menuitem', 'Share').click()
    const sharing = named(page, 'dialog', 'Share “Shared handover”')
    await named(sharing, 'button', remove).waitFor()
    assert.equal(await named(sharing, 'button', 'Add a person…').count(), 0)
    await named(sharing, 'button', 'Done').click()
    await sharing.waitFor({ state: 'hidden' })
    await named(await ask(), 'menuitem', 'Version history').click()
    const history = named(page, 'dialog', 'Version history')
    await history.getByText('Received draft', { exact: true }).waitFor()
    assert.equal(await named(history, 'button', 'Restore as new version').count(), 0)
    await page.keyboard.press('Escape')
    await history.waitFor({ state: 'hidden' })
    const expected = []
    if (editable) {
      await row.press('F2')
      const field = named(page, 'textbox', 'Name')
      await field.fill('Revised handover')
      await field.press('Enter')
      await row.getByText('Revised handover', { exact: true }).waitFor()
      expected.push({ method: 'PATCH', path: base, body: { title: 'Revised handover' }, revision: '0' })
    }
    assert.deepEqual(writes, expected)
    await named(await ask(), 'menuitem', remove).click()
    await page.getByText('Couldn’t remove that', { exact: true }).waitFor()
    assert.equal(await row.isVisible(), true)
    expected.push({ method: 'DELETE', path: leave })
    assert.deepEqual(writes, expected)
    refuse = false
    const countRefresh = page.waitForResponse(response => new URL(response.url()).pathname === `${api}/root`)
    await named(await ask(), 'menuitem', remove).click()
    assert.equal((await (await countRefresh).json()).data.sharedWithMeCount, 0)
    await row.waitFor({ state: 'detached' })
    await page.getByText('Nobody has shared a document with you yet.', { exact: true }).waitFor()
    assert.equal(page.url(), initial)
    assert.deepEqual(writes, [...expected, { method: 'DELETE', path: leave }])
    assert.deepEqual(privateReads, [])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

/** Latest has a home line but no audience. A failed access read must not
 * become an owner grant, even when the user also has personal documents. */
export async function checkLatestMenu(browser, origin, installWorld) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  try {
    const { pages } = await installWorld(context)
    const doc = pages.find(item => item.id === plainId)
    const row = {
      id: doc.id, title: doc.title, kind: doc.kind, status: doc.status,
      createdBy: doc.createdBy, createdAt: doc.createdAt, updatedAt: doc.updatedAt,
      indexing: { state: 'not_applicable' }, mime: null, sizeBytes: '68',
      home: { spaceId, projectId, rootKind: 'personal', spaceName: 'My Documents', projectName: null,
        ownerAgentId: null, parentPath: [{ id: nestedId, title: 'Laundry' }] },
    }
    await context.route('**/api/v1/knowledge/latest*', route => route.fulfill({ json: {
      data: [row], meta: { total: 1, hasMore: false, nextCursor: null, prevCursor: null },
    } }))
    let refused = true
    const reads = []
    await context.route(`**${api}/pages/${plainId}/info`, route => refused
      ? route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
      : route.fallback())
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path.endsWith('/shares')) reads.push(path)
    })
    await page.goto(`${origin}/knowledge-base/latest?view=columns`)
    const item = page.locator(`[data-finder-variant="virtual"][data-finder-row="${plainId}"]`)
    await item.waitFor({ timeout: 90_000 })
    await item.press('Shift+F10')
    const menu = named(page, 'menu', 'Actions for Markdown notes')
    await named(menu, 'menuitem', 'Show in folder').waitFor()
    await named(menu, 'menuitem', 'Share').click()
    const retry = named(page.getByRole('dialog'), 'button', 'Retry')
    await retry.waitFor()
    assert.deepEqual(reads, [])
    refused = false
    const grants = page.waitForResponse(response => new URL(response.url()).pathname === `${api}/pages/${plainId}/shares`)
    await retry.click()
    assert.equal((await grants).status(), 200)
    const dialog = named(page, 'dialog', 'Share “Markdown notes”')
    await named(dialog, 'button', 'Add a person…').waitFor()
    assert.deepEqual(reads, [`${api}/pages/${plainId}/shares`])
    await named(dialog, 'button', 'Done').click()
    await dialog.waitFor({ state: 'hidden' })
    await item.click({ button: 'right' })
    await named(menu, 'menuitem', 'Show in folder').click()
    await page.waitForURL(url => url.pathname.endsWith(`/${nestedId}`))
    await page.locator(`[data-finder-variant="item"][data-finder-row="${plainId}"]`).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
