import assert from 'node:assert/strict'

const editElsewhere = (page, id, name) => page.evaluate(async ({ id, name }) => {
  window.tablesFixture.remoteEdit(id, name)
  await window.tablesFixture.refreshVenues()
}, { id, name })

const changes = (page, table) => page.evaluate(id => window.tablesFixture.writes(id).flatMap(write => write.rows), table)
const change = (id, name, ifVersion) => ({ id, values: { name }, ifVersion })

const holdInsert = async (page, fixture) => {
  await page.goto(`${fixture}?page=table`)
  await page.getByText('The Copper Kettle', { exact: true }).first().waitFor()
  await page.evaluate(() => window.tablesFixture.holdWrites())
  await page.locator('[data-page-header-action="add-row"]').filter({ visible: true }).click()
  await page.waitForFunction(() => window.tablesFixture.heldWrites() === 1)
}

export async function checkLiveEdits(page, fixture, table) {
  const cell = index => page.locator(`[role="gridcell"][data-row="${index}"][data-col="0"]`)
  const field = index => cell(index).getByTestId('cell-editor').locator('input')
  const grid = page.getByRole('grid', { name: 'Rows of Venues', exact: true })
  const open = async (index, name) => {
    await cell(index).dblclick()
    await field(index).fill(name)
  }
  const saved = (id, name) => page.waitForFunction(([table, id, name]) =>
    window.tablesFixture.row(table, id)?.values.name === name, [table, id, name])

  // A slow insert may finish after the person has started a different edit.
  await holdInsert(page, fixture)
  await open(0, 'Copper Lantern')
  await page.evaluate(() => window.tablesFixture.releaseWrites())
  await page.getByTestId('table-bar').getByText('4,341 rows', { exact: true }).waitFor()
  assert.equal(await field(0).inputValue(), 'Copper Lantern')
  assert.equal(await field(0).evaluate(element => element === document.activeElement), true)
  assert.deepEqual(await changes(page, table), [{ values: {} }])
  await field(0).press('Enter')
  await saved('r-1', 'Copper Lantern')
  assert.deepEqual(await changes(page, table), [{ values: {} }, change('r-1', 'Copper Lantern', 1)])

  // The input can disappear without a blur when its virtual row scrolls out.
  // Filter must find the new name, with exactly one versioned write.
  await page.goto(`${fixture}?page=table`)
  await open(0, 'Harbour Lantern')
  assert.equal(await field(0).inputValue(), 'Harbour Lantern')
  await grid.evaluate(element => { element.scrollTop = 3200 })
  await field(0).waitFor({ state: 'detached' })
  const filter = page.getByRole('button', { name: 'Filter', exact: true })
  await filter.click()
  await saved('r-1', 'Harbour Lantern')
  await page.getByRole('button', { name: 'Add a condition' }).first().click()
  await page.getByLabel('Value', { exact: true }).fill('Harbour Lantern')
  await cell(0).getByText('Harbour Lantern', { exact: true }).waitFor()
  assert.deepEqual(await changes(page, table), [change('r-1', 'Harbour Lantern', 1)])

  // A tab can also be activated without moving focus to its button.
  await page.goto(`${fixture}?page=table`)
  await open(0, 'Hollowmere House')
  const view = page.getByRole('tab', { name: 'Hollowmere only', exact: true })
  await view.dispatchEvent('click')
  await saved('r-1', 'Hollowmere House')
  await page.getByRole('tab', { name: 'Hollowmere only', selected: true }).waitFor()
  await cell(0).getByText('Hollowmere House', { exact: true }).waitFor()
  assert.deepEqual(await changes(page, table), [change('r-1', 'Hollowmere House', 1)])

  // A refused value must stay editable. Neither action may replace the row.
  await page.goto(`${fixture}?page=table`)
  await page.locator('[role="gridcell"][data-row="0"][data-col="4"]').dblclick()
  const capacity = page.getByTestId('cell-editor').locator('input')
  await capacity.fill('lots')
  await filter.click()
  await page.getByTestId('cell-editor').getByRole('alert').waitFor()
  assert.equal(await page.getByTestId('filter-editor').count(), 0)
  await view.click()
  assert.equal(await capacity.inputValue(), 'lots')
  assert.equal(await capacity.evaluate(element => element === document.activeElement), true)
  await page.keyboard.press('Escape')
  await capacity.waitFor({ state: 'detached' })
  await filter.click()
  await page.getByTestId('filter-editor').waitFor()
  assert.deepEqual(await changes(page, table), [])

  // A new first row is still the same record the person started typing in.
  await page.goto(`${fixture}?page=table`)
  await open(1, 'Gull House')
  await editElsewhere(page, 'r-1', null)
  await cell(0).getByText('Gull & Lantern', { exact: true }).waitFor()
  assert.equal(await field(0).inputValue(), 'Gull House')
  await field(0).press('Enter')
  await saved('r-2', 'Gull House')
  assert.deepEqual(await changes(page, table), [change('r-2', 'Gull House', 1)])

  // Removing the edited record must not hand a draft or Delete to its neighbour.
  await page.goto(`${fixture}?page=table`)
  await open(1, 'Lost venue')
  await editElsewhere(page, 'r-2', null)
  await cell(1).getByText('Ropewalk Hall', { exact: true }).waitFor()
  assert.equal(await page.getByTestId('cell-editor').count(), 0)
  await grid.press('Delete')
  assert.deepEqual(await changes(page, table), [])

  // A block follows the original records together. Losing an interior row
  // clears the selection even when both ends still exist.
  await page.goto(`${fixture}?page=table`)
  const selected = grid.locator('[role="gridcell"][aria-selected="true"]')
  await cell(1).click()
  await grid.press('Shift+ArrowDown')
  await grid.press('Shift+ArrowDown')
  const names = ['Gull & Lantern', 'Ropewalk Hall', 'The Tidemark']
  assert.deepEqual(await selected.allInnerTexts(), names)
  await editElsewhere(page, 'r-1', null)
  await cell(0).getByText('Gull & Lantern', { exact: true }).waitFor()
  assert.deepEqual(await selected.allInnerTexts(), names)
  await editElsewhere(page, 'r-3', null)
  await cell(1).getByText('The Tidemark', { exact: true }).waitFor()
  assert.equal(await selected.count(), 0)
  await grid.press('Delete')
  assert.deepEqual(await changes(page, table), [])

  // The read arrives while the editor is open. Only Use mine can overwrite it.
  await page.goto(`${fixture}?page=table`)
  await open(0, 'My venue')
  await editElsewhere(page, 'r-1', 'Their venue')
  await cell(0).getByText('Their venue', { exact: true }).waitFor()
  assert.equal(await field(0).inputValue(), 'My venue')
  await field(0).press('Enter')
  const useMine = page.getByRole('button', { name: 'Use mine' })
  await useMine.waitFor()
  await cell(0).getByText('Their venue', { exact: true }).waitFor()
  assert.deepEqual(await changes(page, table), [change('r-1', 'My venue', 1)])
  await useMine.click()
  await saved('r-1', 'My venue')
  assert.deepEqual(await changes(page, table), [change('r-1', 'My venue', 1), change('r-1', 'My venue', 2)])

  // A refusal of the first write must not silently authorize the one queued behind it.
  await page.goto(`${fixture}?page=table`)
  await page.evaluate(() => window.tablesFixture.holdWrites())
  await open(0, 'First edit')
  await field(0).press('Enter')
  await cell(0).getByText('First edit', { exact: true }).waitFor()
  await open(0, 'Second edit')
  await field(0).press('Enter')
  await cell(0).getByText('Second edit', { exact: true }).waitFor()
  assert.deepEqual(await changes(page, table), [])
  await page.evaluate(() => {
    window.tablesFixture.remoteEdit('r-1', 'Other editor')
    window.tablesFixture.releaseWrites()
  })
  await page.waitForFunction(id => window.tablesFixture.writes(id).length >= 2, table)
  await cell(0).getByText('Other editor', { exact: true }).waitFor()
  assert.deepEqual(await changes(page, table), [change('r-1', 'First edit', 1), change('r-1', 'Second edit', 1)])
  await saved('r-1', 'Other editor')
}

export async function checkPhoneEdit(page, fixture, table) {
  const town = page.getByTestId('row-field-town').locator('input')
  await holdInsert(page, fixture)
  await page.getByRole('button', { name: /The Copper Kettle/ }).first().click()
  const path = `/knowledge-base/tables/${table}/rows/r-1`
  await page.locator(`main[data-fixture-path="${path}"]`).waitFor()
  await town.fill('Old town')
  const before = await page.evaluate(() => window.tablesFixture.rowActivity().detailsRead)
  await page.evaluate(() => window.tablesFixture.releaseWrites())
  await page.waitForFunction(count => window.tablesFixture.rowActivity().detailsRead > count, before)
  assert.equal(await page.locator('main').getAttribute('data-fixture-path'), path)
  assert.equal(await town.inputValue(), 'Old town')
  assert.equal(await town.evaluate(element => element === document.activeElement), true)
  assert.deepEqual(await changes(page, table), [{ values: {} }])
  await town.blur()
  await page.getByTestId('row-field-town').getByText('Saved').waitFor()
  assert.deepEqual(await changes(page, table), [{ values: {} }, { id: 'r-1', values: { town: 'Old town' }, ifVersion: 1 }])

  await page.goto(`${fixture}?page=row`)
  await town.fill('New town')
  await editElsewhere(page, 'r-1', 'Updated venue')
  await page.getByText('Updated venue', { exact: true }).waitFor()
  assert.equal(await town.inputValue(), 'New town')
  await town.blur()
  await page.getByRole('button', { name: 'Use mine' }).waitFor()
  assert.deepEqual(await changes(page, table), [{ id: 'r-1', values: { town: 'New town' }, ifVersion: 1 }])
  assert.equal(await town.inputValue(), 'Hollowmere')
}
