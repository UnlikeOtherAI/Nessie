import assert from 'node:assert/strict'
import { undoDeletedRow } from './run-row-removal.mjs'

const tableId = '7b000000-0000-4000-8000-000000000007'

/** The second page used to push the blank editor down another 200 rows.
 * Wait for a real row beyond the first page before typing without refocusing. */
export async function checkPagedInsert(page, fixture, table) {
  await page.goto(`${fixture}?page=table`)
  const cell = index => page.locator(`[role="gridcell"][data-row="${index}"][data-col="0"]`)
  await cell(0).getByText('The Copper Kettle', { exact: true }).waitFor()
  await page.locator('[data-page-header-action="add-row"]').filter({ visible: true }).click()
  await cell(201).getByText('The Copper Kettle 26', { exact: true }).waitFor()
  const field = cell(200).getByTestId('cell-editor').getByRole('textbox', { name: 'Name', exact: true })
  await field.waitFor()
  assert.equal(await field.inputValue(), '')
  assert.equal(await field.evaluate(element => document.activeElement === element), true)
  await page.keyboard.type('Harbour House')
  await page.keyboard.press('Enter')
  await cell(200).getByText('Harbour House', { exact: true }).waitFor()
  await page.waitForFunction(id => window.tablesFixture.row(id, 'r-4341')?.values.name === 'Harbour House', table)
  assert.deepEqual(await page.evaluate(id => window.tablesFixture.writes(id), table), [
    { table: 'venues', mode: 'insert', rows: [{ values: {} }] },
    { table: 'venues', mode: 'update', rows: [{ id: 'r-4341', ifVersion: 1, values: { name: 'Harbour House' } }] },
  ])
}

/** The starter table has a text field, a long-text field and a Yes/No box. */
export const checkNewTableRows = async page => {
  const empty = page.getByTestId('grid-no-rows')
  await empty.getByText('No rows yet.', { exact: true }).waitFor()
  const options = name => page.getByRole('button', { name: `Options for the column ${name}`, exact: true })
  for (const name of ['Name', 'Notes', 'Done']) await options(name).waitFor()
  const cell = (row, col) => page.locator(`[role="gridcell"][data-row="${row}"][data-col="${col}"]`)
  const editor = page.getByTestId('cell-editor').getByRole('textbox', { name: 'Name', exact: true })
  const writes = () => page.evaluate(id => window.tablesFixture.writes(id), tableId)

  await empty.getByRole('button', { name: 'Add row', exact: true }).click()
  await editor.fill('Quayside stall')
  assert.ok(await editor.evaluate(field => document.activeElement === field))
  // Activate the toolbar without a pointer press. The click alone does not
  // transfer focus, so the panel must take it before a condition hides the row.
  await page.getByRole('button', { name: 'Filter', exact: true }).dispatchEvent('click')
  await page.locator('[data-testid="filter-editor"]:focus-within').waitFor()
  await editor.waitFor({ state: 'detached' })
  await page.waitForFunction(id => window.tablesFixture.writes(id).length >= 2, tableId)
  assert.deepEqual((await writes()).map(write => write.mode), ['insert', 'update'])
  await page.keyboard.press('Escape')
  await page.getByTestId('filter-editor').waitFor({ state: 'hidden' })
  await cell(0, 1).click()
  await cell(0, 0).getByText('Quayside stall', { exact: true }).waitFor()
  const search = page.getByPlaceholder('Search this table')
  const bulk = page.getByTestId('grid-bulk-bar')
  await cell(0, 0).hover()
  await page.getByLabel('Select row 1', { exact: true }).check()
  await bulk.getByText('1 row selected', { exact: true }).waitFor()
  await search.fill('Market stall')
  await page.getByTestId('grid-no-match').waitFor()
  assert.equal(await bulk.count(), 0, 'a hidden row must not stay selected')
  await page.locator('[data-page-header-action="add-row"]').filter({ visible: true }).click()
  await editor.waitFor()
  assert.equal(await page.getByTestId('grid-no-match').count(), 0)
  assert.equal(await page.getByRole('grid').getAttribute('aria-rowcount'), '1')
  await editor.pressSequentially('Market stall')
  await editor.press('Enter')
  await cell(0, 0).getByText('Market stall', { exact: true }).waitFor()
  await search.fill('')
  await cell(1, 0).getByText('Market stall', { exact: true }).waitFor()
  await page.waitForFunction(id => window.tablesFixture.writes(id).length >= 4, tableId)
  const edits = await writes()
  assert.deepEqual(edits.map(write => write.mode), ['insert', 'update', 'insert', 'update'])
  assert.deepEqual(edits[1].rows[0], { id: 'r-1', ifVersion: 1, values: { name: 'Quayside stall' } })
  assert.deepEqual(edits[3].rows[0], { id: 'r-2', ifVersion: 1, values: { name: 'Market stall' } })

  // Two searches with equal counts would both pass the server's expectedCount check.
  const all = page.getByLabel('Select every row showing', { exact: true })
  await search.fill('Market')
  await cell(0, 0).getByText('Market stall', { exact: true }).waitFor()
  await all.check()
  await bulk.getByRole('button', { name: 'Delete 1 row', exact: true }).waitFor()
  await search.fill('Quayside')
  await cell(0, 0).getByText('Quayside stall', { exact: true }).waitFor()
  assert.equal(await all.isChecked(), false)
  assert.equal(await bulk.count(), 0, 'the new result needs a fresh selection')
  await search.fill('')
  await cell(1, 0).getByText('Market stall', { exact: true }).waitFor()
  assert.equal(await bulk.count(), 0)
  assert.equal((await writes()).length, 4)

  for (const name of ['Name', 'Notes']) {
    await options(name).click()
    await page.getByRole('menuitem', { name: 'Hide', exact: true }).click()
    await options(name).waitFor({ state: 'detached' })
  }
  await page.getByTestId('grid-add-line').click()
  const done = cell(2, 0).getByRole('checkbox', { name: 'Done', exact: true })
  await cell(2, 0).and(page.locator('[aria-selected="true"]')).waitFor()
  assert.equal(await cell(2, 0).getAttribute('aria-selected'), 'true')
  assert.equal(await done.isChecked(), false)
  assert.equal((await writes()).length, 5, 'adding a blank row sends the insert alone')
  await page.keyboard.press('Space')
  await page.waitForFunction(id => window.tablesFixture.writes(id).length >= 6, tableId)
  const updated = await writes()
  assert.equal(updated.length, 6)
  assert.deepEqual(updated[5].rows[0], { id: 'r-3', ifVersion: 1, values: { done: true } })
  assert.equal(await done.isChecked(), true)

  // An inserted row's local placeholder must never come back after deletion.
  await cell(2, 0).hover()
  await page.getByLabel('Select row 3', { exact: true }).check()
  await page.getByRole('button', { name: 'Delete 1 row', exact: true }).click()
  await page.getByText('1 row deleted.', { exact: true }).waitFor()
  await cell(2, 0).waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('gridcell').getByRole('checkbox', { name: 'Done', exact: true }).count(), 2)
  await undoDeletedRow(page).click()
  await done.waitFor()
  assert.equal(await done.isChecked(), true, 'Undo restores the saved value rather than an empty placeholder')
  const changes = (await writes()).slice(6)
  assert.deepEqual(changes.map(({ mode, ids }) => ({ mode, ids })), [
    { mode: 'delete', ids: ['r-3'] }, { mode: 'restore', ids: ['r-3'] },
  ])
}
