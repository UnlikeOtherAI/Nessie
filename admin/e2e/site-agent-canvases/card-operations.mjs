import assert from 'node:assert/strict'

/** Exercise the real card owner through the same page MCP bridge the SDK exposes. */
export const verifyCardOperations = async ({ page, url, width, inspect, invoke, semantic, clickObserved }) => {
  await page.goto(`${url}&readonly=1`)
  if (url.includes('crowded=1')) {
    const snapshot = await inspect(page)
    assert.equal(snapshot.truncated, true)
    assert.equal(snapshot.capabilityStatus, 'truncated')
  }
  const epic = (await semantic(page, 'kanban_inspect')).groups[0]
  assert.ok(epic)
  assert.equal((await invoke(page, 'kanban_open', { ref: epic.ref })).status, 'dispatched')
  assert.equal((await page.evaluate(() => window.__canvasFixture.calls)).at(-1).taskId,
    '17000000-0000-4000-8000-000000000012')
  await page.goto(`${url}&long=1&readonly=1`)
  let board = await semantic(page, 'kanban_inspect')
  assert.equal((await inspect(page)).capabilities.some(tool => tool.name === 'kanban_move'), false)
  const first = board.tickets.find(ticket => ticket.label === 'Ticket 1')
  assert.ok(first)
  assert.equal(board.tickets.some(ticket => ticket.label === 'Ticket 30'), false)
  const column = board.columns.find(column => column.name === 'To do')
  assert.ok(column.canScrollDown)
  assert.equal((await invoke(page, 'kanban_scroll', { ref: 'invented', direction: 'down' })).status, 'failed')
  const positions = () => page.locator('[data-kanban-scroll]').evaluateAll(elements => elements.map(el => el.scrollTop))
  const before = await positions()
  assert.equal((await invoke(page, 'kanban_scroll', { ref: column.ref, direction: 'down', amount: 600 })).status,
    'dispatched')
  const after = await positions()
  assert.ok(after[0] > before[0])
  assert.equal(after[1], before[1], 'Scrolling one column must not scroll its neighbour')
  for (let attempt = 0; attempt < 20; attempt++) {
    board = await semantic(page, 'kanban_inspect')
    const current = board.columns.find(column => column.name === 'To do')
    if (!current.canScrollDown) break
    assert.equal((await invoke(page, 'kanban_scroll', { ref: current.ref, direction: 'down', amount: 1000 })).status,
      'dispatched')
  }
  board = await semantic(page, 'kanban_inspect')
  const last = board.tickets.find(ticket => ticket.label === 'Ticket 30')
  assert.ok(last, 'Every card can be reached through the exposed column operation')
  const lastCard = page.locator('[data-kanban-card]').filter({ hasText: 'Ticket 30' })
  await lastCard.evaluate(element => element.setAttribute('data-nessie-private', ''))
  assert.equal((await invoke(page, 'kanban_open', { ref: last.ref })).status, 'failed')
  await lastCard.evaluate(element => element.removeAttribute('data-nessie-private'))
  board = await semantic(page, 'kanban_inspect')
  const target = board.tickets.find(ticket => ticket.label === 'Ticket 30')
  assert.equal((await invoke(page, 'kanban_open', { ref: target.ref })).status, 'dispatched')
  assert.equal((await page.evaluate(() => window.__canvasFixture.calls)).at(-1).taskId,
    '17000000-0000-4000-8000-000000000129')
  assert.equal((await invoke(page, 'kanban_open', { ref: target.ref })).status, 'failed', 'Opening retires the lease')
  if (width === 390) {
    const snapshot = await inspect(page)
    const pager = snapshot.controls.find(control => control.role === 'button' && /2/.test(control.name)
      && !control.disabled)
    assert.ok(pager, 'The ordinary page control exposes the next column')
    await clickObserved(page, 'button', pager.name)
    await page.waitForFunction(() => {
      const viewport = document.querySelector('[data-kanban-board-viewport]')
      return viewport && viewport.scrollLeft >= viewport.clientWidth - 1
    })
    board = await semantic(page, 'kanban_inspect')
    assert.ok(board.columns.some(column => column.name === 'Doing'))
    assert.equal((await invoke(page, 'kanban_scroll', { ref: column.ref, direction: 'down' })).status, 'failed')
  }
  await page.goto(url)
  board = await semantic(page, 'kanban_inspect')
  const moving = board.tickets.find(ticket => ticket.label === 'First ticket')
  assert.ok(moving)
  if (width === 390) {
    const pager = (await inspect(page)).controls.find(control => control.role === 'button' && /2/.test(control.name))
    await clickObserved(page, 'button', pager.name)
    await page.waitForFunction(() => {
      const viewport = document.querySelector('[data-kanban-board-viewport]')
      return viewport && viewport.scrollLeft >= viewport.clientWidth - 1
    })
  }
  board = await semantic(page, 'kanban_inspect')
  const doing = board.columns.find(column => column.name === 'Doing')
  assert.equal((await invoke(page, 'kanban_move', { ref: moving.ref, targetRef: doing.ref, placement: 'after' })).status,
    'dispatched')
  await page.locator('[data-kanban-column="17000000-0000-4000-8000-000000000002"] '
    + '[data-kanban-card="17000000-0000-4000-8000-000000000010"]').waitFor({ state: 'visible' })
  assert.equal((await invoke(page, 'kanban_open', { ref: moving.ref })).status, 'failed', 'Data refresh retires old refs')
  await page.goto(`${url}&managed=1`)
  board = await semantic(page, 'kanban_inspect')
  assert.equal((await invoke(page, 'kanban_move', { ref: board.tickets[0].ref, targetRef: board.tickets[1].ref,
    placement: 'after' })).status, 'failed')
  assert.equal((await page.evaluate(() => window.__canvasFixture.calls)).length, 0)

}
