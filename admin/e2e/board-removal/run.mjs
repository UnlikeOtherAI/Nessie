import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_PORT } from '../navigation/lib/config.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { createConnectedBoardSourceFixtures, ids } from '../connected-board-sources/fixtures.mjs'

const adminUrl = `http://localhost:${ADMIN_PORT}`
const settings = `/projects/${ids.project}/boards/${ids.localBoard}/settings`
const archivedTaskId = '99999999-9999-4999-8999-999999999999'
const activeTaskId = '99999999-9999-4999-8999-999999999998'
const archivedTask = {
  ...Object.fromEntries(['agentId', 'parentTaskId', 'type', 'runId', 'dueDate', 'archivedAt', 'purpose',
    'assigneeUserId', 'assigneeAgentId', 'assigneeName', 'ownerUserId', 'ownerName', 'createdByUserId',
    'iterationId', 'storyPoints', 'externalLink'].map((key) => [key, null])),
  id: archivedTaskId, organizationId: ids.organization, projectId: ids.project,
  boardId: ids.localBoard, columnId: ids.column, position: 0, status: 'inbox', priority: 'medium',
  title: 'Preserved ticket', detail: 'The archived ticket remains readable.', labels: [], fieldValues: {},
  commentCount: 1, attachmentCount: 0, viewerCanEdit: false,
  createdAt: '2026-09-27T12:00:00Z', updatedAt: '2026-09-27T12:00:00Z',
}
const screenshots = resolve('../e2e/screenshots/board-removal')
await mkdir(screenshots, { recursive: true })

const fixture = ({ failActiveRead = false } = {}) => {
  const base = createConnectedBoardSourceFixtures()
  const calls = []
  const sourceCalls = []
  let archived = false
  let removed = false
  let failArchiveRead = false
  let truncated = false
  const board = (id, name, isDefault) => ({
    id, projectId: ids.project, name, isDefault, systemNameKey: null,
    iconEmoji: null, position: isDefault ? 0 : 1, filter: { sources: 'all' },
    archivedAt: !isDefault && archived ? '2026-09-27T12:00:00Z' : null,
    columns: [{ id: ids.column, boardId: id, category: 'todo', name: 'To do', systemNameKey: null, position: 0, stateBindings: [] }],
  })
  return {
    calls, sourceCalls, unhandled: base.unhandled,
    recoverActiveRead: () => { failActiveRead = false },
    setArchiveFailure: (value) => { failArchiveRead = value },
    truncateBoard: () => { truncated = true },
    respond: async (route, request) => {
      const url = new URL(request.url())
      const json = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
      if (url.pathname === `/api/v1/tasks/${archivedTaskId}/evals`) {
        return json({ taskId: archivedTaskId, evals: [], progress: null })
      }
      for (const id of [archivedTaskId, activeTaskId]) {
        if (url.pathname === `/api/v1/tasks/${id}/live-verification`) return json(null)
        if (url.pathname !== `/api/v1/tasks/${id}`) continue
        const boardId = id === archivedTaskId ? ids.localBoard : ids.board
        return json({
          ...archivedTask, id, boardId, parent: null, progress: null,
          boardPlacement: { boardId, columnId: ids.column, position: 0 },
          ...(id === activeTaskId ? { title: 'Different board', detail: 'Do not open in this archive.' } : {}),
        })
      }
      if (url.pathname.endsWith('/99999999-9999-4999-8999-999999999999/attachments')) return json({ attachments: [] })
      if (url.pathname.endsWith('/99999999-9999-4999-8999-999999999999/comments')) return json({
        comments: [{ id: 'fdfdfdfd-fdfd-4dfd-8dfd-fdfdfdfdfdfd', taskId: '99999999-9999-4999-8999-999999999999',
          author: { kind: 'external', provider: 'linear', externalUserId: 'qa', displayName: 'QA reviewer' },
          body: 'The archived discussion remains readable.', attachments: [], external: null,
          viewerCanEdit: true, viewerCanDelete: true, editedAt: null,
          createdAt: '2026-09-27T12:00:00Z', updatedAt: '2026-09-27T12:00:00Z' }], total: 1, nextCursor: null,
      })
      if (url.pathname.endsWith('/99999999-9999-4999-8999-999999999999/checklist')) return json({
        title: 'Preserved checklist', steps: [{ id: 'step', key: 'review', title: 'Review ticket',
          instructions: 'Review the ticket', completedAt: null, result: 'Review evidence retained' }],
      })
      if (url.pathname === `/api/v1/tasks/projects/${ids.project}/boards/${ids.localBoard}/tasks`) return json({
        tasks: truncated ? [] : [archivedTask], truncated, epics: [],
      })
      if (url.pathname === '/api/v1/tasks/board-sources/providers') return json([{ provider: 'linear', methods: ['oauth'] }])
      if (url.pathname === '/api/v1/tasks/board-sources/connections') return json([{
        id: ids.connection, provider: 'linear', status: 'active', isOwnedByViewer: true, externalAccountId: 'QA Linear',
      }])
      if (url.pathname === `/api/v1/tasks/board-sources/connections/${ids.connection}/containers`) return json([
        { key: 'qa', label: 'QA team', container: { teamId: 'qa' } },
      ])
      if (url.pathname === `/api/v1/tasks/projects/${ids.project}/sources` && request.method() === 'POST') {
        sourceCalls.push(request.postDataJSON())
        return json({ id: ids.source })
      }
      if (url.pathname === `/api/v1/tasks/projects/${ids.project}/boards`) {
        if (url.searchParams.get('archived') === 'true' ? failArchiveRead : failActiveRead) {
          return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again.' } } })
        }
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

const checkArchivedTicketLink = async (page, fixtures) => {
  const detail = page.getByRole('dialog', { name: 'Preserved ticket', exact: true })
  const address = `${adminUrl}${settings}?task=${archivedTaskId}`
  await page.waitForURL(address)
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'hidden' })
  await page.waitForURL(adminUrl + settings)

  // The search result knows the ticket, but it doesn't select a board.
  const link = `${adminUrl}/projects/${ids.project}/board?task=${archivedTaskId}`
  await page.goto(link)
  await page.waitForURL(address)
  await detail.getByText('The archived ticket remains readable.', { exact: true }).waitFor()
  assert.equal(await detail.getByRole('button', { name: 'Edit description' }).count(), 0)
  assert.equal(await page.getByTestId('task-comment-composer').count(), 0)
  await page.reload()
  await detail.getByText('The archived discussion remains readable.', { exact: true }).waitFor()

  fixtures.truncateBoard()
  fixtures.setArchiveFailure(true)
  await page.goto(link)
  const alert = page.getByRole('alert').filter({ hasText: 'That ticket’s board is not available yet.' })
  await alert.waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  fixtures.setArchiveFailure(false)
  await alert.getByRole('button', { name: 'Retry' }).click()
  await page.waitForURL(address)
  await detail.getByText('The archived ticket remains readable.', { exact: true }).waitFor()
  assert.equal(await detail.getByRole('checkbox', { name: /Review ticket/ }).isDisabled(), true)

  await page.goto(`${adminUrl}${settings}?task=${activeTaskId}`)
  await page.getByRole('dialog').getByText('That ticket is no longer available to you.').waitFor()
  assert.equal(await page.getByText('Do not open in this archive.').count(), 0)
  assert.deepEqual(fixtures.calls, [{ action: 'archive' }])
}

const checkNewBoardFromArchive = async (page) => {
  const open = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Boards', exact: true }) })
    .getByRole('button', { name: 'New board', exact: true })
  const dialog = page.getByRole('dialog', { name: 'New board' })
  const name = dialog.getByRole('textbox', { name: 'Name' })
  const columns = dialog.getByLabel('Starting columns')
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  await open.click()
  await columns.selectOption(ids.board)
  assert.equal(await columns.locator('option').count(), 2, 'only defaults and the active board are offered')
  await dialog.getByRole('button', { name: 'Create board' }).click()
  assert.equal(await name.getAttribute('aria-invalid'), 'true')
  await cancel.click()
  await dialog.waitFor({ state: 'hidden' })
  await open.click()
  assert.equal(await name.getAttribute('aria-invalid'), null, 'a new attempt starts without validation errors')
  assert.equal(await columns.inputValue(), 'defaults')
  await cancel.click()
  await dialog.waitFor({ state: 'hidden' })
}

for (const viewport of ['desktop', 'phone']) {
  const browser = await launchBrowser()
  try {
    for (const action of ['delete', 'archive', 'move']) {
      const fixtures = fixture({ failActiveRead: action === 'move' })
      const context = await openViewportContext(browser, { name: viewport, route: fixtures.respond, token: 'board-removal-test' })
      const { page, errors } = await context.newPage()
      try {
        await page.goto(adminUrl + settings)
        if (action === 'move') {
          const retry = page.getByText("Couldn't load board settings.").getByRole('button', { name: 'Retry' })
          await retry.waitFor()
          assert.equal(await page.getByText('This board no longer exists.').count(), 0)
          assert.deepEqual(fixtures.calls, [])
          fixtures.recoverActiveRead()
          await retry.click()
        }
        try {
          await page.getByRole('button', { name: 'Delete board', exact: true }).click()
        } catch (error) {
          const headings = await page.getByRole('heading').allTextContents()
          throw new Error(JSON.stringify({ viewport, action, path: new URL(page.url()).pathname,
            headings, errors, unhandled: fixtures.unhandled.map(({ pathname }) => pathname) }), { cause: error })
        }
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
        if (action === 'delete') {
          assert.equal(fixtures.calls[0].confirmed, true)
          await page.getByRole('tab', { name: 'Archived boards', exact: true }).click()
          await page.getByText('No archived boards.', { exact: true }).waitFor()
          assert.equal(await page.getByText('No boards yet.', { exact: true }).count(), 0)
          await checkNewBoardFromArchive(page)
          await page.getByRole('tab', { name: 'Active boards', exact: true }).click()
          await page.getByRole('link', { name: 'Open board', exact: true }).waitFor()
        }
        if (action === 'move') assert.equal(fixtures.calls[0].targetBoardId, ids.board)
        if (action === 'archive') {
          await page.getByRole('tab', { name: 'Archived boards', exact: true }).click()
          await page.getByText('Imported work', { exact: true }).waitFor()
          await page.screenshot({ path: resolve(screenshots, `${viewport}-archived-directory.png`), fullPage: true })
          await checkNewBoardFromArchive(page)
          await page.getByRole('link', { name: 'Open board', exact: true }).click()
          await page.getByText('This board is archived.', { exact: false }).waitFor()
          assert.equal(await page.getByRole('button', { name: 'Make default', exact: true }).count(), 0)
          assert.equal(await page.locator('[data-kanban-drag-handle]').count(), 0)
          await page.getByText('Preserved ticket', { exact: true }).click()
          await page.getByRole('dialog', { name: 'Preserved ticket', exact: true }).waitFor()
          await page.getByRole('dialog').getByText('The archived ticket remains readable.', { exact: true }).waitFor()
          await page.getByText('The archived discussion remains readable.', { exact: true }).waitFor()
          assert.equal(await page.getByRole('checkbox', { name: /Review ticket/ }).isDisabled(), true)
          assert.equal(await page.getByRole('dialog').getByRole('button', { name: /Save result|Edit comment|Delete comment/ }).count(), 0)
          await page.screenshot({ path: resolve(screenshots, `${viewport}-archived-ticket.png`), fullPage: true })
          await checkArchivedTicketLink(page, fixtures)
        }
        assert.deepEqual(errors, [])
      } finally { await context.close() }
    }
    const fixtures = fixture()
    const context = await openViewportContext(browser, { name: viewport, route: fixtures.respond, token: 'board-source-home-test' })
    const { page, errors } = await context.newPage()
    try {
      await page.goto(`${adminUrl}${settings}?tab=sources`)
      await page.getByRole('button', { name: 'Connect a source', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Connect a source', exact: true })
      const submit = dialog.getByRole('button', { name: 'Add source', exact: true })
      assert.equal(await submit.isDisabled(), true, 'choose what to bring in before adding a source')
      await dialog.getByLabel('What to bring in').selectOption('qa')
      assert.equal(await dialog.getByLabel('Destination board').count(), 0, 'settings already identify the board')
      await page.screenshot({ path: resolve(screenshots, `${viewport}-source-destination.png`), fullPage: true })
      await submit.click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(fixtures.sourceCalls.length, 1)
      assert.deepEqual(fixtures.sourceCalls[0], {
        boardId: ids.localBoard, connectionId: ids.connection, container: { teamId: 'qa' }, name: 'QA team',
      })
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  } finally { await browser.close() }
}
console.log('Board removal: desktop and phone delete confirmation, archive doorway, and explicit move passed.')
