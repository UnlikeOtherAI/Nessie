import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { createConnectedBoardSourceFixtures, ids } from '../connected-board-sources/fixtures.mjs'

const origin = `http://localhost:${process.env.NESSIE_ADMIN_PORT || 5455}`
const phase = process.env.BOARDS_EVIDENCE_PHASE || 'after'
const evidence = resolve(process.env.BOARDS_EVIDENCE || '../e2e/screenshots/boards-only')
await mkdir(evidence, { recursive: true })
const browser = await launchBrowser()
try {
  for (const name of ['desktop', 'phone']) {
    const base = createConnectedBoardSourceFixtures()
    const writes = []
    let failCreate = true
    const board = {
      id: ids.localBoard, projectId: ids.project, name: 'Delivery', systemNameKey: null,
      iconEmoji: null, position: 0, isDefault: true, archivedAt: null,
      filter: { sources: 'all' },
      ...(phase === 'before' ? { style: 'kanban' } : {}),
      columns: [{ id: ids.column, boardId: ids.localBoard, name: 'To do', systemNameKey: null,
        category: 'todo', position: 0, stateBindings: [] }],
    }
    const context = await openViewportContext(browser, { name, token: 'boards-only-test',
      route: async (route, request) => {
        const path = new URL(request.url()).pathname
        const json = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
        if (path === `/api/v1/tasks/projects/${ids.project}/boards`) {
          if (request.method() === 'POST') {
            writes.push(request.postDataJSON())
            if (failCreate) {
              failCreate = false
              return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TEST_ERROR', message: 'Try again' } }) })
            }
            Object.assign(board, request.postDataJSON())
            return json(board)
          }
          return json([board])
        }
        if (path === `/api/v1/tasks/projects/${ids.project}/boards/${ids.localBoard}` && request.method() === 'PATCH') {
          writes.push(request.postDataJSON())
          Object.assign(board, request.postDataJSON())
          return json(board)
        }
        if (path === `/api/v1/tasks/projects/${ids.project}/sources`) return json([])
        return base.respond(route, request)
      } })
    try {
      const { page, errors } = await context.newPage()
      const shot = async (state) => page.screenshot({ path: resolve(evidence, `${phase}-${name}-${state}.png`), fullPage: true, animations: 'disabled' })
      await page.goto(`${origin}/projects/${ids.project}/settings?section=boards`)
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Boards', exact: true }) })
      await section.getByRole('button', { name: 'New board', exact: true }).waitFor()
      await shot('directory')
      await section.getByRole('button', { name: 'New board', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'New board', exact: true })
      await dialog.waitFor()
      await shot('create')
      if (phase === 'after') {
        assert.doesNotMatch(await dialog.innerText(), /kanban|iterations|scrum|board style/i)
        await dialog.getByRole('button', { name: 'Create board', exact: true }).click()
        assert.equal(writes.length, 0, 'empty name does not submit')
        await dialog.getByRole('textbox').fill('Support')
        await dialog.getByRole('button', { name: 'Create board', exact: true }).click()
        await dialog.getByText('Could not create the board', { exact: false }).waitFor()
        assert.equal(await dialog.getByRole('textbox').inputValue(), 'Support')
        await dialog.getByRole('button', { name: 'Create board', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        assert.deepEqual(writes, [{ name: 'Support' }, { name: 'Support' }])
      } else await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      board.name = 'Delivery'
      await page.goto(`${origin}/projects/${ids.project}/boards/${ids.localBoard}/settings`)
      const field = page.getByRole('textbox', { name: 'Board name' })
      await field.waitFor()
      await shot('settings')
      if (phase === 'after') {
        assert.equal(await page.getByLabel('Board style').count(), 0)
        assert.doesNotMatch((await page.locator('main').allTextContents()).join(' '), /kanban|iterations|scrum/i)
        await field.fill('Customer support')
        await Promise.all([page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().endsWith(`/boards/${ids.localBoard}`)), field.blur()])
        await page.reload()
        await field.waitFor()
        assert.equal(await field.inputValue(), 'Customer support')
        assert.equal(writes.at(-1).name, 'Customer support')
        assert.ok(writes.every((write) => !('style' in write)))
        await page.getByText('Open board', { exact: true }).first().click()
        await page.locator('[data-kanban-board-viewport]').waitFor()
        assert.doesNotMatch((await page.locator('main').allTextContents()).join(' '), /kanban|iterations|scrum|plan sprint/i)
      }
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
} finally { await browser.close() }
console.log(`boards-only ${phase}: desktop and phone passed`)
