#!/usr/bin/env node
// Real API/database + headless board gestures. No mocked writes: reloads and
// API reads prove promotion, sibling order and preserved epic membership.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const shots = fileURLToPath(new URL('../../../e2e/screenshots/ticket-grouping/', import.meta.url))
const runId = Date.now().toString(36)
const screenshot = async (page, name) => {
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
  await page.screenshot({ path: `${shots}/${name}.png` })
}
const eventually = async (read, matches, message) => {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const value = await read()
    if (matches(value)) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(message)
}
const dragFrom = async (page, handle, target, { center = false, after = false } = {}) => {
  await handle.scrollIntoViewIfNeeded()
  const from = await handle.boundingBox()
  const to = await target.boundingBox()
  assert.ok(from && to, 'drag targets visible')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2, { steps: 3 })
  await page.mouse.move(to.x + to.width / 2, to.y + (center ? to.height / 2 : after ? to.height - 3 : 3), { steps: 20 })
  if (center) await page.locator('[data-kanban-group-ready="true"]').waitFor({ timeout: 5000 })
  await page.mouse.up()
}
const drag = (page, source, target, options) => dragFrom(
  page, page.locator(`[data-kanban-card="${source}"] [data-kanban-drag-handle]`), target, options,
)
const main = async () => {
  if (!databaseUrl()) throw new Error('grouping evaluation needs DATABASE_URL')
  await assertFreshServersAvailable()
  const apiServer = await startApi()
  const adminServer = await startAdmin()
  let browser
  try {
    const seed = await seedTeam(apiServer)
    const token = seed.token
    const project = await call('/api/projects', {
      token, method: 'POST', body: { name: `Ticket groups ${runId}`, teamId: seed.team.id },
    })
    const [board] = await call(`/api/projects/${project.id}/boards`, { token })
    const todo = board.columns.find((column) => column.category === 'todo')
    const doing = board.columns.find((column) => column.category === 'in_progress')
    assert.ok(todo && doing)
    const create = async (title) => {
      const task = await call('/api/tasks', { token, method: 'POST', body: { title, projectId: project.id, boardId: board.id } })
      await call(`/api/tasks/${task.id}/move`, { token, method: 'POST', body: { columnId: todo.id } })
      return task
    }
    // Simultaneous ordinary column moves share the same ordering writer as group moves.
    const [parent, first, second, third, loose] = await Promise.all(
      ['Release', 'Build interface', 'Check permissions', 'Write guide', 'Independent ticket']
        .map((name) => create(`${name} ${runId}`)),
    )
    const read = (id) => call(`/api/tasks/${id}`, { token })
    const search = () => call(`/api/tasks/search?parentTaskId=${parent.id}&includeArchived=true`, { token })
    browser = await launchBrowser()
    const desktop = await openViewportContext(browser, { name: 'desktop', token })
    const { page, errors } = await desktop.newPage()
    const url = `${ADMIN_URL}/projects/${project.id}/board?board=${board.id}&view=cards`
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page.locator(`[data-kanban-card="${parent.id}"]`).waitFor({ timeout: 60000 })
    await drag(page, first.id, page.locator(`[data-kanban-card="${parent.id}"]`), { center: true })
    await eventually(() => read(first.id), (task) => task.parentTaskId === parent.id, 'group persisted')
    assert.equal((await read(parent.id)).type.role, 'epic')
    const group = (columnId) => page.locator(`[data-kanban-column="${columnId}"] [data-kanban-epic="${parent.id}"]`)
    await group(todo.id).waitFor()
    for (const task of [second, third]) {
      await drag(page, task.id, group(todo.id).locator('[data-kanban-group-open]'), { center: true })
      await eventually(() => read(task.id), (row) => row.parentTaskId === parent.id, 'added child persisted')
      await group(todo.id).locator(`[data-kanban-card="${task.id}"]`).waitFor()
    }
    await drag(page, third.id, group(todo.id).locator(`[data-kanban-card="${first.id}"]`))
    await eventually(search, (rows) => rows[0]?.id === third.id, 'sibling order persisted')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await group(todo.id).waitFor()
    assert.deepEqual(await group(todo.id).locator('[data-kanban-child]').evaluateAll((rows) => rows.map((row) => row.dataset.kanbanChild)),
      [third.id, first.id, second.id])
    await group(todo.id).getByRole('button', { name: /^Collapse/ }).click()
    assert.equal(await group(todo.id).locator('[data-kanban-child]').count(), 0)
    await group(todo.id).getByText('3 tickets inside').waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await group(todo.id).getByRole('button', { name: /^Expand/ }).waitFor()
    await group(todo.id).getByRole('button', { name: /^Expand/ }).click()
    const siblingStage = (await read(second.id)).status
    const destination = page.locator(`[data-kanban-dropzone="${doing.id}"]`)
    await drag(page, first.id, destination)
    await eventually(() => read(first.id), (row) => row.status === 'in_progress' && row.parentTaskId === parent.id,
      'stage move preserved epic')
    await group(doing.id).locator(`[data-kanban-child="${first.id}"]`).waitFor()
    assert.equal(await group(todo.id).locator('[data-kanban-child]').count(), 2)
    assert.equal((await read(second.id)).status, siblingStage, 'sibling stayed in its stage')
    const boardRead = () => call(`/api/projects/${project.id}/boards/${board.id}/tasks`, { token })
    const childStagePosition = (await boardRead()).tasks.find((task) => task.id === first.id).position
    const roots = () => page.locator(`[data-kanban-column="${todo.id}"]`)
      .locator('[data-kanban-epic], [data-kanban-card]:not([data-kanban-child])')
      .evaluateAll((rows) => rows.map((row) => row.dataset.kanbanEpic ?? row.dataset.kanbanCard))
    await group(todo.id).getByRole('button', { name: /^Collapse/ }).click()
    await dragFrom(page, group(todo.id).locator('[data-kanban-group-drag-handle]'),
      page.locator(`[data-kanban-card="${loose.id}"]`), { after: true })
    await eventually(roots, (ids) => ids.indexOf(parent.id) > ids.indexOf(loose.id), 'collapsed group moved below loose ticket')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await group(todo.id).waitFor()
    assert.deepEqual(await roots(), [loose.id, parent.id], 'whole group position survives reload')
    assert.equal((await boardRead()).tasks.find((task) => task.id === first.id).position,
      childStagePosition, 'reordering one epic projection leaves its other stage alone')
    await dragFrom(page, group(todo.id).locator('[data-kanban-group-drag-handle]'),
      page.locator(`[data-kanban-card="${loose.id}"]`))
    await eventually(roots, (ids) => ids[0] === parent.id, 'group moved above loose ticket')
    assert.equal((await read(second.id)).status, siblingStage, 'group order keeps child status')
    await group(todo.id).getByRole('button', { name: /^Expand/ }).click()
    await mkdir(shots, { recursive: true })
    await screenshot(page, 'desktop-expanded')
    await group(todo.id).getByRole('button', { name: /^Collapse/ }).click()
    await screenshot(page, 'desktop-collapsed')
    assert.deepEqual(errors, [], 'no browser errors')
    await desktop.close()

    const phone = await openViewportContext(browser, { name: 'phone', token })
    const mobile = await phone.newPage()
    await mobile.page.goto(url, { waitUntil: 'domcontentloaded' })
    const mobileGroup = mobile.page.locator(`[data-kanban-column="${todo.id}"] [data-kanban-epic="${parent.id}"]`)
    await mobileGroup.waitFor({ timeout: 60000 })
    await mobileGroup.scrollIntoViewIfNeeded()
    await screenshot(mobile.page, 'phone-expanded')
    await mobileGroup.getByRole('button', { name: /^Collapse/ }).click()
    await screenshot(mobile.page, 'phone-collapsed')
    assert.equal(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'phone page fits')
    assert.deepEqual(mobile.errors, [])
    await phone.close()
    process.stdout.write('Ticket grouping: concurrent moves, promotion, children and group order, reload, collapse, stages and phone passed.\n')
  } finally {
    await browser?.close()
    await Promise.all([stopProcess(apiServer), stopProcess(adminServer)])
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
