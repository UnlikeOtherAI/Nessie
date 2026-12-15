#!/usr/bin/env node
// Real API/database + headless board gestures. No mocked writes: reloads and
// API reads prove promotion, sibling order and membership at each drop target.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const shots = process.env.NESSIE_TICKET_GROUPING_ARTIFACTS_DIR
  ?? fileURLToPath(new URL('../../../e2e/screenshots/ticket-grouping/', import.meta.url))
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
const movingTicket = async (page, source, pointer) => {
  const preview = page.locator('[data-kanban-drag-preview]')
  await preview.waitFor({ timeout: 5000 })
  const rect = await preview.boundingBox()
  assert.ok(rect && Math.abs(rect.width - source.rect.width) < 2 && Math.abs(rect.height - source.rect.height) < 2,
    'the moving ticket keeps its actual card or row dimensions')
  assert.equal((await preview.innerText()).replace(/\s+/g, ' ').trim(), source.text,
    'the moving ticket retains its title, metadata and visible content')
  const grip = await preview.locator('[data-kanban-drag-grip]').first().boundingBox()
  assert.ok(grip && Math.abs(grip.x + grip.width / 2 - pointer.x) < 2
    && Math.abs(grip.y + grip.height / 2 - pointer.y) < 2,
  `the grabbed handle follows the cursor (${JSON.stringify({ grip, pointer })})`)
  assert.equal(await preview.evaluate((node) => Boolean(node.closest('.admin-overlay-root'))), true,
    'the preview paints outside the clipped board layers')
}
const dragFrom = async (page, handle, target, {
  center = false, after = false, above = false, preview, moving, cancel = false,
} = {}) => {
  await page.locator('[data-kanban-board-viewport][aria-busy="false"]').waitFor()
  await handle.waitFor()
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
  await handle.scrollIntoViewIfNeeded()
  const from = await handle.boundingBox()
  const to = await target.boundingBox()
  assert.ok(from && to, 'drag targets visible')
  const source = await handle.evaluate((node) => {
    const ticket = node.closest('[data-kanban-card], [data-kanban-group]')
    return { rect: ticket.getBoundingClientRect().toJSON(), text: ticket.innerText.replace(/\s+/g, ' ').trim() }
  })
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  // The distance sensor consumes the event that crosses its 8 px threshold.
  // A fourth step gives it the first active move before measuring the copy.
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2, { steps: 4 })
  await movingTicket(page, source, { x: from.x + from.width / 2 + 12, y: from.y + from.height / 2 })
  if (moving) {
    const point = { x: from.x + from.width / 2 - 64, y: from.y + from.height / 2 + 16 }
    await page.mouse.move(point.x, point.y, { steps: 5 })
    await movingTicket(page, source, point)
    await screenshot(page, moving)
  }
  const targetY = to.y + (above ? -4 : center ? to.height / 2 : after ? to.height - 3 : 3)
  await page.mouse.move(to.x + to.width / 2, targetY, { steps: 20 })
  if (center) {
    try { await page.locator('[data-kanban-group-ready="true"]').waitFor({ timeout: 5000 }) } catch (cause) {
      await page.screenshot({ path: `${shots}/drag-failure.png` })
      const hit = await page.evaluate(({ x, y }) => {
        const node = document.elementFromPoint(x, y)
        return { hit: node?.closest('[data-kanban-card], [data-kanban-group], [data-kanban-dropzone]')?.dataset,
          dragging: document.querySelector('[data-kanban-board-viewport]')?.getAttribute('data-kanban-dragging') }
      }, { x: to.x + to.width / 2, y: targetY })
      throw new Error(`Grouping preview failed: ${JSON.stringify({ from, to, current: await target.boundingBox(), hit })}`,
        { cause })
    }
  }
  await movingTicket(page, source, { x: to.x + to.width / 2, y: targetY })
  await preview?.(to)
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.locator('[data-kanban-drag-preview]').waitFor({ state: 'detached' })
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
    const project = await call('/api/v1/tasks/projects', {
      token, method: 'POST', body: { name: `Ticket groups ${runId}`, teamId: seed.team.id },
    })
    const [board] = await call(`/api/v1/tasks/projects/${project.id}/boards`, { token })
    const todo = board.columns.find((column) => column.category === 'todo')
    const doing = board.columns.find((column) => column.category === 'in_progress')
    assert.ok(todo && doing)
    const create = async (title) => {
      const task = await call('/api/v1/tasks', { token, method: 'POST', body: {
        title, purpose: 'Keep this ticket description visible while dragging.', projectId: project.id, boardId: board.id,
      } })
      await call(`/api/v1/tasks/${task.id}/move`, { token, method: 'POST', body: { columnId: todo.id } })
      return task
    }
    // Simultaneous ordinary column moves share the same ordering writer as group moves.
    const [parent, first, second, third, loose] = await Promise.all(
      ['Release', 'Build interface', 'Check permissions', 'Write guide', 'Independent ticket']
        .map((name) => create(`${name} ${runId}`)),
    )
    // Keep the visual starting order deterministic after exercising concurrent writes.
    for (const task of [loose, third, second, first, parent]) {
      await call(`/api/v1/tasks/${task.id}/move`, { token, method: 'POST', body: { columnId: todo.id, position: 0 } })
    }
    const read = (id) => call(`/api/v1/tasks/${id}`, { token })
    const search = () => call(`/api/v1/tasks/search?parentTaskId=${parent.id}&includeArchived=true`, { token })
    browser = await launchBrowser()
    const desktop = await openViewportContext(browser, { name: 'desktop', token })
    const { page, errors } = await desktop.newPage()
    const url = `${ADMIN_URL}/projects/${project.id}/board?board=${board.id}&view=cards`
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page.locator(`[data-kanban-card="${parent.id}"]`).waitFor({ timeout: 60000 })
    await mkdir(shots, { recursive: true })
    await drag(page, first.id, page.locator(`[data-kanban-card="${parent.id}"]`), {
      center: true,
      moving: 'desktop-card-moving',
      preview: async (target) => {
        assert.ok(Math.abs((await page.locator(`[data-kanban-card="${parent.id}"]`).boundingBox()).height - target.height) < 2,
          'grouping highlight does not change the ticket collision area')
      },
    })
    await eventually(() => read(first.id), (task) => task.parentTaskId === parent.id, 'group persisted')
    assert.equal((await read(parent.id)).type.role, 'epic')
    const group = (columnId) => page.locator(`[data-kanban-column="${columnId}"] [data-kanban-epic="${parent.id}"]`)
    await group(todo.id).waitFor()
    const rootIds = () => page.locator(`[data-kanban-column="${todo.id}"]`)
      .locator('[data-kanban-epic], [data-kanban-card]:not([data-kanban-child])')
      .evaluateAll((rows) => rows.map((row) => row.dataset.kanbanEpic ?? row.dataset.kanbanCard))
    await mkdir(shots, { recursive: true })
    for (const task of [second, third]) {
      await group(todo.id).getByRole('button', { name: /^Collapse/ }).click()
      const groupTop = (await group(todo.id).boundingBox()).y
      await drag(page, task.id, group(todo.id).locator('[data-kanban-group-open]'), {
        center: true,
        preview: async () => {
          const previewTop = (await group(todo.id).boundingBox()).y
          assert.ok(Math.abs(previewTop - groupTop) < 2,
            `hovering the epic opens its children without sorting it away (${groupTop} → ${previewTop})`)
          await group(todo.id).locator('[data-kanban-child]').first().waitFor()
          await screenshot(page, 'desktop-drop-preview')
        },
      })
      await eventually(() => read(task.id), (row) => row.parentTaskId === parent.id, 'added child persisted')
      await group(todo.id).getByRole('button', { name: /^Expand/ }).click()
      await group(todo.id).locator(`[data-kanban-card="${task.id}"]`).waitFor()
    }
    const epicHandle = await group(todo.id).locator('[data-kanban-group-drag-handle]').boundingBox()
    const childHandle = await group(todo.id).locator('[data-kanban-drag-handle]').first().boundingBox()
    assert.ok(epicHandle && childHandle && Math.abs(epicHandle.x - childHandle.x) < 10,
      'epic and ticket handles align on the right')
    assert.equal(await group(todo.id).locator('[data-kanban-group-drag-handle] svg').getAttribute('data-icon'),
      await group(todo.id).locator('[data-kanban-drag-handle] svg').first().getAttribute('data-icon'),
      'epic and tickets share the grip glyph')

    const rootPreview = async (columnId, name) => {
      const marker = page.locator(`[data-kanban-root-drop="${columnId}"]`)
      try { await marker.waitFor({ timeout: 5000 }) } catch (cause) {
        await page.screenshot({ path: `${shots}/root-drop-failure.png` })
        const state = await page.locator('[data-kanban-board-viewport]').evaluate((viewport) => ({
          dragging: viewport.dataset.kanbanDragging,
          targets: [...viewport.querySelectorAll('[data-drop-over], [data-kanban-group-ready="true"], [data-kanban-placeholder]')]
            .map((node) => ({ ...node.dataset, rect: node.getBoundingClientRect().toJSON() })),
        }))
        throw new Error(`Root destination preview missing: ${JSON.stringify(state)}`, { cause })
      }
      assert.equal(await marker.count(), 1, 'one destination slot is visible')
      assert.equal(await page.locator('[data-kanban-epic] [data-kanban-root-drop]').count(), 0,
        'destination slot is outside the epic')
      assert.ok((await marker.boundingBox()).width > 100, 'destination marker spans the root track')
      await screenshot(page, name)
    }
    await drag(page, second.id, page.locator(`[data-kanban-card="${loose.id}"]`), {
      after: true,
      moving: 'desktop-child-moving',
      preview: async (target) => {
        await rootPreview(todo.id, 'desktop-detach-below')
        const marker = await page.locator(`[data-kanban-root-drop="${todo.id}"]`).boundingBox()
        assert.ok(marker.y >= target.y + target.height - 1, 'append marker is below the final root ticket')
      },
    })
    await eventually(() => read(second.id), (row) => row.parentTaskId === null, 'drag below roots detached child')
    await eventually(rootIds, (ids) => ids.at(-1) === second.id, 'detached child landed at the previewed last slot')
    await page.locator('[data-kanban-root-drop]').waitFor({ state: 'detached' })
    await drag(page, second.id, group(todo.id).locator('[data-kanban-group-open]'), { center: true })
    await eventually(() => read(second.id), (row) => row.parentTaskId === parent.id, 'appended child rejoined epic')
    await drag(page, second.id, group(todo.id), {
      above: true,
      preview: async (target) => {
        await rootPreview(todo.id, 'desktop-detach-above')
        const marker = await page.locator(`[data-kanban-root-drop="${todo.id}"]`).boundingBox()
        assert.ok(marker.y < target.y, 'root marker is above the epic')
        assert.ok(Math.abs((await group(todo.id).boundingBox()).y - target.y) < 2,
          'root preview does not move the epic away from the pointer')
      },
    })
    await eventually(() => read(second.id), (row) => row.parentTaskId === null, 'drag above epic detached child')
    await eventually(rootIds, (ids) => ids.indexOf(second.id) < ids.indexOf(parent.id), 'detached child sorted above epic')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator(`[data-kanban-card="${second.id}"]:not([data-kanban-child])`).waitFor()
    await drag(page, second.id, group(todo.id).locator('[data-kanban-group-open]'), { center: true })
    await eventually(() => read(second.id), (row) => row.parentTaskId === parent.id, 'detached child rejoined epic')
    await group(todo.id).locator(`[data-kanban-child="${second.id}"]`).waitFor()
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
    await drag(page, first.id, destination, {
      preview: async () => {
        await rootPreview(doing.id, 'desktop-detach-empty')
        assert.ok((await page.locator(`[data-kanban-root-drop="${doing.id}"]`).boundingBox()).height >= 44,
          'empty root column shows a ticket-sized drop slot')
      },
    })
    await eventually(() => read(first.id), (row) => row.status === 'in_progress' && row.parentTaskId === null,
      'drop in another column root changed stage and detached child')
    await page.locator(`[data-kanban-card="${first.id}"]:not([data-kanban-child])`).waitFor()
    await drag(page, first.id, group(todo.id).locator('[data-kanban-group-open]'), { center: true })
    await eventually(() => read(first.id), (row) => row.status === siblingStage && row.parentTaskId === parent.id,
      'cross-column epic drop changed stage and attached child')
    // The ordinary API stage move still retains membership and projects the epic.
    await call(`/api/v1/tasks/${first.id}/move`, { token, method: 'POST', body: { columnId: doing.id } })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await group(doing.id).locator(`[data-kanban-child="${first.id}"]`).waitFor()
    assert.equal(await group(todo.id).locator('[data-kanban-child]').count(), 2)
    assert.equal((await read(second.id)).status, siblingStage, 'sibling stayed in its stage')
    const boardRead = () => call(`/api/v1/tasks/projects/${project.id}/boards/${board.id}/tasks`, { token })
    const childStagePosition = (await boardRead()).tasks.find((task) => task.id === first.id).position
    const roots = rootIds
    await group(todo.id).getByRole('button', { name: /^Collapse/ }).click()
    await dragFrom(page, group(todo.id).locator('[data-kanban-group-drag-handle]'),
      page.locator(`[data-kanban-card="${loose.id}"]`), { after: true, moving: 'desktop-epic-moving' })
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
    await screenshot(page, 'desktop-expanded')
    const orderBeforeCancel = await roots()
    await dragFrom(page, group(todo.id).locator('[data-kanban-group-drag-handle]'),
      page.locator(`[data-kanban-card="${loose.id}"]`), {
        after: true, cancel: true, moving: 'desktop-expanded-epic-moving',
      })
    assert.deepEqual(await roots(), orderBeforeCancel, 'cancelling an epic drag keeps its order')
    await group(todo.id).getByRole('button', { name: /^Collapse/ }).click()
    await screenshot(page, 'desktop-collapsed')
    await page.goto(url.replace('view=cards', 'view=lines'), { waitUntil: 'domcontentloaded' })
    await group(todo.id).waitFor()
    await drag(page, loose.id, group(todo.id).locator('[data-kanban-group-open]'), {
      center: true, cancel: true, moving: 'desktop-line-moving',
    })
    assert.equal((await read(loose.id)).parentTaskId, null, 'cancelling a line drag keeps membership')
    assert.deepEqual(errors, [], 'no browser errors')
    await desktop.close()

    const phone = await openViewportContext(browser, { name: 'phone', token })
    const mobile = await phone.newPage()
    await mobile.page.goto(url, { waitUntil: 'domcontentloaded' })
    const mobileGroup = mobile.page.locator(`[data-kanban-column="${todo.id}"] [data-kanban-epic="${parent.id}"]`)
    await mobileGroup.waitFor({ timeout: 60000 })
    await mobileGroup.scrollIntoViewIfNeeded()
    await screenshot(mobile.page, 'phone-expanded')
    const touchHandle = mobileGroup.locator('[data-kanban-drag-handle]').first()
    await touchHandle.scrollIntoViewIfNeeded()
    const touchRect = await touchHandle.boundingBox()
    const touchSource = await touchHandle.evaluate((node) => {
      const ticket = node.closest('[data-kanban-card]')
      return { rect: ticket.getBoundingClientRect().toJSON(), text: ticket.innerText.replace(/\s+/g, ' ').trim() }
    })
    const phoneOrder = await mobileGroup.locator('[data-kanban-child]').evaluateAll((rows) => rows.map((row) => row.dataset.kanbanChild))
    const touch = await mobile.page.context().newCDPSession(mobile.page)
    const point = { x: touchRect.x + touchRect.width / 2, y: touchRect.y + touchRect.height / 2 }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    await mobile.page.locator('[data-kanban-drag-preview]').waitFor({ timeout: 5000 })
    await movingTicket(mobile.page, touchSource, point)
    point.x -= 40; point.y += 30
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] })
    await movingTicket(mobile.page, touchSource, point)
    await screenshot(mobile.page, 'phone-child-moving')
    await mobile.page.keyboard.press('Escape')
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await mobile.page.locator('[data-kanban-drag-preview]').waitFor({ state: 'detached' })
    assert.deepEqual(await mobileGroup.locator('[data-kanban-child]').evaluateAll((rows) => rows.map((row) => row.dataset.kanbanChild)),
      phoneOrder, 'cancelling a touch drag keeps sibling order')
    await touch.detach()
    await mobileGroup.getByRole('button', { name: /^Collapse/ }).click()
    await screenshot(mobile.page, 'phone-collapsed')
    assert.equal(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'phone page fits')
    assert.deepEqual(mobile.errors, [])
    await phone.close()
    process.stdout.write('Ticket grouping: full card/child/epic cursor previews, promotion, stable collapsed preview, visible outside drop slots, detach/rejoin, cross-column drops, shared handles, order, reload and phone passed.\n')
  } finally {
    await browser?.close()
    await Promise.all([stopProcess(apiServer), stopProcess(adminServer)])
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
