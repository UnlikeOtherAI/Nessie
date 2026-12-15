#!/usr/bin/env node
// Epics against the real stack (docs/standards/ticket-types-and-epics.md; the
// plan's delivery §7.4): an epic and two of its tickets made through the
// dialog a person uses, the board's List view drawing them as a tree, a fold
// that survives a reload, the type filter narrowing the list, an API move of
// a ticket to another board taking it out of its epic and carrying its type
// by name, and a board removal's move keeping a tree whole. The pure-fixture
// halves are admin/e2e/board-list/ and the task-dialog suite's `epic` and
// `child` scenarios. It starts the API and admin when none answer on this
// worktree's ports (NAV_E2E_API_PORT / NAV_E2E_ADMIN_PORT) and adopts them
// otherwise; on a fresh database the owner comes from the bootstrap.

import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const SCREENSHOTS = fileURLToPath(new URL('../../../e2e/screenshots/project-usability/', import.meta.url))
const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

const shot = async (page, name) => {
  await mkdir(SCREENSHOTS, { recursive: true })
  await page.screenshot({ path: `${SCREENSHOTS}/epics-${name}.png` })
}

const typesOf = async (token, projectId, boardId) => {
  const { types } = await call(`/api/v1/tasks/projects/${projectId}/boards/${boardId}/types`, { token })
  return Object.fromEntries(types.map((type) => [type.name, type]))
}

const boardRead = (token, projectId, boardId) => call(`/api/v1/tasks/projects/${projectId}/boards/${boardId}/tasks`, { token })

const waitForTask = async (token, projectId, boardId, title) => {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const found = (await boardRead(token, projectId, boardId)).tasks.find((task) => task.title === title)
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`board ${boardId} never showed ${JSON.stringify(title)}`)
}

const gotoBoard = async (page, projectId, boardId, extra = '') => {
  await page.goto(`${ADMIN_URL}/projects/${projectId}/board?board=${boardId}${extra}`, { waitUntil: 'domcontentloaded' })
}

const openNewTask = async (page) => {
  const action = page.locator('[data-page-header-action="new-task"]:visible')
  await action.or(page.getByRole('button', { name: 'More page actions' })).first().waitFor({ timeout: 60_000 })
  if (await action.count()) await action.first().click()
  else { await page.getByRole('button', { name: 'More page actions' }).click(); await page.getByRole('menuitem', { name: 'New task' }).click() }
  return page.getByRole('dialog', { name: 'New task' })
}

const chooseType = async (page, dialog, name) => {
  await dialog.locator('[data-task-type-field]').getByRole('button', { name: 'Type' }).click()
  await page.getByRole('listbox', { name: 'Type' }).getByRole('option', { name }).click()
}

/** Configure → List: the doorway a person takes to the list. */
const openListView = async (page) => {
  const configure = page.getByRole('button', { name: 'Configure' })
  const more = page.getByRole('button', { name: 'More page actions' })
  await configure.or(more).first().waitFor({ timeout: 60_000 })
  await (await configure.count() > 0 ? configure : more).click()
  await page.getByRole('menuitemradio', { name: /^List/ }).or(page.getByRole('menuitem', { name: /^List/ })).first().click()
  await page.waitForURL((url) => url.searchParams.get('view') === 'list')
  await page.locator('[data-board-list]').waitFor()
}

/** The list as drawn: titles, indented by depth, skipping folded groups. */
const shape = (page) => page.locator('[data-board-list]').evaluate((list) => {
  const rows = []
  const walk = (ul, depth) => {
    if (ul.hidden) return
    for (const item of ul.children) {
      rows.push(`${'  '.repeat(depth)}${item.querySelector(':scope > .board-list-row .board-list-title').textContent}`)
      const children = item.querySelector(':scope > .board-list-children')
      if (children) walk(children, depth + 1)
    }
  }
  walk(list.querySelector('.board-list-tree'), 0)
  return rows
})

/**
 * The list as a tree, order aside: which rows are at the top, and which rows
 * each one heads. The order within a column follows the board read (newest
 * first until a drag pins it), which the fixture suite pins; this one pins
 * what the real stack links to what.
 */
const treeOf = (rows) => {
  const top = []
  const children = {}
  let head = null
  for (const row of rows) {
    if (row.startsWith('  ')) {
      (children[head] ??= []).push(row.trim())
    } else {
      head = row
      top.push(row)
    }
  }
  for (const list of Object.values(children)) list.sort()
  return { children, top: top.sort() }
}
const tree = async (page) => treeOf(await shape(page))

const main = async () => {
  if (!databaseUrl()) throw new Error('the epics journey needs DATABASE_URL')
  const apiServer = await startApi()
  const adminServer = await startAdmin()
  let browser
  try {
    const seed = await seedTeam(apiServer)
    const token = seed.token
    const project = await call('/api/v1/tasks/projects', { body: { name: `Epics ${runId}`, teamId: seed.team.id }, method: 'POST', token })
    const [board] = await call(`/api/v1/tasks/projects/${project.id}/boards`, { token })
    const types = await typesOf(token, project.id, board.id)
    assert.deepEqual(Object.keys(types).sort(), ['Bug', 'Epic', 'Feature'], 'a new board carries the three built-in types')

    // A loose bug on the board from the start, for the filter to leave out.
    const bug = await call('/api/v1/tasks', {
      body: { boardId: board.id, projectId: project.id, title: `Login fails ${runId}`, typeId: types.Bug.id },
      method: 'POST',
      token,
    })

    browser = await launchBrowser()
    const desktop = await openViewportContext(browser, { name: 'desktop', token })
    const { page, errors } = await desktop.newPage()

    // 1. An epic, and two tickets made from its own dialog.
    const epicTitle = `Payments revamp ${runId}`
    const childTitles = [`Card form ${runId}`, `Saved cards ${runId}`]
    await gotoBoard(page, project.id, board.id)
    const create = await openNewTask(page)
    await create.getByRole('textbox', { name: 'Title' }).fill(epicTitle)
    await chooseType(page, create, 'Epic')
    assert.equal(await create.locator('[data-task-epic-field]').count(), 0, 'an epic is in no epic: the field is gone')
    await create.getByRole('button', { name: 'Create task' }).click()
    await create.waitFor({ state: 'hidden' })
    const epic = await waitForTask(token, project.id, board.id, epicTitle)
    assert.equal(epic.type?.role, 'epic')
    await page.locator(`[data-kanban-epic="${epic.id}"] [data-kanban-group-open]`).first().click()
    const epicDialog = page.getByRole('dialog', { name: 'Task details' })
    const section = epicDialog.locator('[data-task-epic-children]')
    await section.getByText('No tickets in this epic yet.').waitFor()
    for (const title of childTitles) {
      await section.getByRole('button', { name: 'Add ticket' }).click()
      const child = page.getByRole('dialog', { name: 'New task' })
      await child.locator('[data-task-epic-field] [data-task-epic-value]').getByText(epicTitle).waitFor()
      await child.getByRole('textbox', { name: 'Title' }).fill(title)
      await chooseType(page, child, 'Feature')
      await child.getByRole('button', { name: 'Create task' }).click()
      await section.getByText(title).waitFor()
    }
    await section.getByText('Tickets in this epic · 0 of 2 done').waitFor()
    await shot(page, '01-epic-dialog')
    const [cardForm, savedCards] = await Promise.all(
      childTitles.map((title) => waitForTask(token, project.id, board.id, title)),
    )
    assert.deepEqual([cardForm.parentTaskId, savedCards.parentTaskId], [epic.id, epic.id], 'both were made in the epic')
    await epicDialog.getByRole('button', { name: 'Close', exact: true }).first().click()
    await epicDialog.waitFor({ state: 'hidden' })
    // 2. Configure → List: the tree.
    await openListView(page)
    const whole = { children: { [epicTitle]: [...childTitles].sort() }, top: [bug.title, epicTitle].sort() }
    assert.deepEqual(await tree(page), whole, 'the epic heads its tickets')
    await shot(page, '02-list-tree')

    // 3. A fold survives a reload.
    const chevron = page.locator(`[data-board-list-item="${epic.id}"] > .board-list-row [data-board-list-chevron]`)
    await chevron.click()
    assert.deepEqual(await tree(page), { children: {}, top: whole.top }, 'folded: its tickets are away')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('[data-board-list]').waitFor()
    assert.equal(await chevron.getAttribute('aria-expanded'), 'false', 'the fold is remembered on this device')
    await chevron.click()

    // 4. The type filter narrows the list; the epic stays as the Features' context.
    await gotoBoard(page, project.id, board.id, `&view=list&type=${types.Feature.id}`)
    await page.locator('[data-board-list]').waitFor()
    await page.waitForFunction((title) => !document.querySelector('[data-board-list]')?.textContent?.includes(title), bug.title)
    assert.deepEqual(await tree(page), { children: whole.children, top: [epicTitle] }, 'only Features, under their epic')
    assert.ok(await page.locator(`[data-board-list-item="${epic.id}"] > .board-list-row`).evaluate((row) =>
      row.classList.contains('board-list-row-context')), 'the epic, no Feature, is a context row')
    await shot(page, '03-list-filtered')

    // 5. An API move to another board takes a ticket out of its epic and carries its type by name.
    const dev = await call(`/api/v1/tasks/projects/${project.id}/boards`, { body: { name: `Dev ${runId}` }, method: 'POST', token })
    const devTypes = await typesOf(token, project.id, dev.id)
    const moved = await call(`/api/v1/tasks/${savedCards.id}/move`, { body: { columnId: dev.columns[0].id }, method: 'POST', token })
    assert.deepEqual(
      [moved.boardId, moved.parentTaskId, moved.type?.id, moved.type?.name],
      [dev.id, null, devTypes.Feature.id, 'Feature'],
    )
    const read = await boardRead(token, project.id, board.id)
    assert.deepEqual(read.epics.map((entry) => [entry.id, entry.progress]), [[epic.id, { done: 0, total: 1 }]])
    await gotoBoard(page, project.id, board.id, '&view=list')
    await page.locator('[data-board-list]').waitFor()
    assert.deepEqual(await tree(page), { children: { [epicTitle]: [childTitles[0]] }, top: whole.top })

    // 6. Removal's move keeps a tree whole on the board it moves to.
    const doomed = await call(`/api/v1/tasks/projects/${project.id}/boards`, { body: { name: `Doomed ${runId}` }, method: 'POST', token })
    const doomedTypes = await typesOf(token, project.id, doomed.id)
    const doomedEpic = await call('/api/v1/tasks', {
      body: { boardId: doomed.id, projectId: project.id, title: `Search revamp ${runId}`, typeId: doomedTypes.Epic.id },
      method: 'POST',
      token,
    })
    const doomedChild = await call('/api/v1/tasks', {
      body: {
        boardId: doomed.id, parentTaskId: doomedEpic.id, projectId: project.id, title: `Index titles ${runId}`,
        typeId: doomedTypes.Feature.id,
      },
      method: 'POST',
      token,
    })
    await call(`/api/v1/tasks/projects/${project.id}/boards/${doomed.id}/remove`, {
      body: { action: 'move', targetBoardId: dev.id },
      method: 'POST',
      token,
    })
    const onDev = await boardRead(token, project.id, dev.id)
    const carried = onDev.tasks.find((task) => task.id === doomedChild.id)
    assert.equal(carried?.parentTaskId, doomedEpic.id, 'the tree moved whole')
    assert.deepEqual(onDev.epics.map((entry) => entry.id), [doomedEpic.id])
    await gotoBoard(page, project.id, dev.id, '&view=list')
    await page.locator('[data-board-list]').waitFor()
    assert.deepEqual(await tree(page), {
      children: { [doomedEpic.title]: [doomedChild.title] },
      top: [doomedEpic.title, childTitles[1]].sort(),
    })
    await shot(page, '04-dev-after-removal')

    assert.deepEqual(errors, [], 'no page errors')
    await desktop.close()
    console.log(`epics e2e: passed (${SCREENSHOTS})`)
  } finally {
    await browser?.close()
    await stopProcess(adminServer)
    await stopProcess(apiServer)
  }
}

await main()
