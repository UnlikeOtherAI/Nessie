import assert from 'node:assert/strict'

/** The rendered Archived track is scrollable/openable, never a real destination column. */
export const verifyArchivedCards = async ({ page, url, width, inspect, invoke, semantic, clickObserved }) => {
  await page.goto(`${url}&archived=1`)
  let board = await semantic(page, 'kanban_inspect')
  const moving = board.tickets.find(ticket => ticket.label === 'First ticket')
  assert.ok(moving)
  if (width === 390) {
    const pager = (await inspect(page)).controls.find(control => control.role === 'button' && /3/.test(control.name))
    assert.ok(pager)
    await clickObserved(page, 'button', pager.name)
    await page.waitForFunction(() => {
      const viewport = document.querySelector('[data-kanban-board-viewport]')
      return viewport && viewport.scrollLeft >= viewport.clientWidth * 2 - 1
    })
    board = await semantic(page, 'kanban_inspect')
  }
  const archived = board.columns.find(column => column.archived)
  assert.ok(archived?.canScrollDown, 'An overflowing Archived track must expose its column lease')
  assert.ok(board.tickets.some(ticket => ticket.label === 'Archived ticket 1'), 'Archived card ids must be inspectable')
  const refused = await invoke(page, 'kanban_move', { ref: moving.ref, targetRef: archived.ref, placement: 'after' })
  assert.equal(refused.status, 'failed')
  assert.equal(refused.error, 'kanban_archived_destination_unavailable')
  assert.equal((await page.evaluate(() => window.__canvasFixture.calls)).length, 0)
  assert.equal(board.tickets.some(ticket => ticket.label === 'Archived ticket 30'), false)
  for (let attempt = 0; attempt < 20; attempt++) {
    board = await semantic(page, 'kanban_inspect')
    const column = board.columns.find(column => column.archived)
    if (!column.canScrollDown) break
    assert.equal((await invoke(page, 'kanban_scroll', { ref: column.ref, direction: 'down', amount: 1000 })).status,
      'dispatched')
  }
  board = await semantic(page, 'kanban_inspect')
  const last = board.tickets.find(ticket => ticket.label === 'Archived ticket 30')
  assert.ok(last, 'The last archived card must be reachable by semantic scrolling')
  assert.equal((await invoke(page, 'kanban_open', { ref: last.ref })).status, 'dispatched')
  const calls = await page.evaluate(() => window.__canvasFixture.calls)
  assert.deepEqual(calls, [{ kind: 'open', taskId: '17000000-0000-4000-8000-000000000329' }])
}
