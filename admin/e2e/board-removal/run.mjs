import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_PORT } from '../navigation/lib/config.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { createConnectedBoardSourceFixtures, ids } from '../connected-board-sources/fixtures.mjs'

const adminUrl = `http://localhost:${ADMIN_PORT}`
const settings = `/projects/${ids.project}/boards/${ids.localBoard}/settings`
const screenshots = resolve('../e2e/screenshots/board-removal')
await mkdir(screenshots, { recursive: true })

const fixture = () => {
  const base = createConnectedBoardSourceFixtures()
  const calls = []
  let archived = false
  let removed = false
  const board = (id, name, isDefault) => ({
    id, projectId: ids.project, name, isDefault, style: 'kanban', systemNameKey: null,
    iconEmoji: null, position: isDefault ? 0 : 1, filter: { sources: 'all' },
    archivedAt: !isDefault && archived ? '2026-09-27T12:00:00Z' : null,
    columns: [{ id: ids.column, boardId: id, category: 'todo', name: 'To do', systemNameKey: null, position: 0, stateBindings: [] }],
  })
  return {
    calls,
    respond: async (route, request) => {
      const url = new URL(request.url())
      const json = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
      if (url.pathname === `/api/projects/${ids.project}/boards`) {
        const local = board(ids.localBoard, 'Imported work', false)
        return json(url.searchParams.get('archived') === 'true'
          ? archived && !removed ? [local] : []
          : [board(ids.board, 'Nessie originals', true), ...(!removed && !archived ? [local] : [])])
      }
      if (url.pathname.endsWith(`/boards/${ids.localBoard}/remove`)) {
        const body = request.postDataJSON()
        calls.push(body)
        archived = body.action === 'archive'
        removed = body.action !== 'archive'
        return json({ ok: true })
      }
      return base.respond(route, request)
    },
  }
}

for (const viewport of ['desktop', 'phone']) {
  const browser = await launchBrowser()
  try {
    for (const action of ['delete', 'archive', 'move']) {
      const fixtures = fixture()
      const context = await openViewportContext(browser, { name: viewport, route: fixtures.respond, token: 'board-removal-test' })
      const { page, errors } = await context.newPage()
      try {
        await page.goto(adminUrl + settings)
        await page.getByRole('button', { name: 'Delete board', exact: true }).click()
        const choice = page.getByLabel('What should happen to the tickets?')
        await choice.selectOption(action)
        if (action === 'move') {
          const destination = page.getByLabel('Destination board')
          assert.equal(await destination.locator('option').count(), 2, 'only the other active board is offered')
          await destination.selectOption(ids.board)
        }
        await page.screenshot({ path: resolve(screenshots, `${viewport}-${action}-choice.png`), fullPage: true })
        if (action === 'delete') {
          await page.getByRole('button', { name: 'Continue', exact: true }).click()
          await page.getByRole('dialog', { name: 'Delete “Imported work” and all its tickets?' }).waitFor()
          assert.equal(fixtures.calls.length, 0, 'first step never deletes tickets')
          await page.screenshot({ path: resolve(screenshots, `${viewport}-delete-confirm.png`), fullPage: true })
          await page.getByTestId('confirm-dialog-cancel').click()
          await choice.waitFor()
          assert.equal(fixtures.calls.length, 0, 'cancelling confirmation preserves the board')
          await page.getByRole('button', { name: 'Continue', exact: true }).click()
          await page.getByTestId('confirm-dialog-confirm').click()
        } else {
          await page.getByRole('button', { name: action === 'move' ? 'Move to another board' : 'Archive board', exact: true }).click()
        }
        await page.waitForURL('**/settings?section=boards')
        assert.equal(fixtures.calls.length, 1)
        assert.equal(fixtures.calls[0].action, action)
        if (action === 'delete') assert.equal(fixtures.calls[0].confirmed, true)
        if (action === 'move') assert.equal(fixtures.calls[0].targetBoardId, ids.board)
        if (action === 'archive') {
          await page.getByRole('tab', { name: 'Archived boards', exact: true }).click()
          await page.getByText('Imported work', { exact: true }).waitFor()
          await page.screenshot({ path: resolve(screenshots, `${viewport}-archived-directory.png`), fullPage: true })
          await page.getByRole('link', { name: 'Open board', exact: true }).click()
          await page.getByText('This board is archived.', { exact: false }).waitFor()
          assert.equal(await page.getByRole('button', { name: 'Make default', exact: true }).count(), 0)
        }
        assert.deepEqual(errors, [])
      } finally { await context.close() }
    }
  } finally { await browser.close() }
}
console.log('Board removal: desktop and phone delete confirmation, archive doorway, and explicit move passed.')
