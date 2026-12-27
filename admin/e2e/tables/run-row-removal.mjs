import assert from 'node:assert/strict'

const missing = "This row isn't there any more."
const writes = (page, tableId) => page.evaluate(id => window.tablesFixture.writes(id), tableId)
export const undoDeletedRow = page => page.getByRole('button')
  .filter({ has: page.getByText('1 row deleted.', { exact: true }) })
  .filter({ has: page.getByText('Undo', { exact: true }) })

/** Another writer deletes row one before this person submits their two-row selection. */
export const checkGridDeletion = async (page, fixture, tableId) => {
  await page.goto(`${fixture}?page=table&write=gone`)
  for (const number of [1, 2]) {
    await page.locator(`[role="gridcell"][data-row="${number - 1}"][data-col="0"]`).hover()
    await page.getByLabel(`Select row ${number}`, { exact: true }).check()
  }
  await page.getByRole('button', { name: 'Delete 2 rows', exact: true }).click()
  const undo = undoDeletedRow(page).filter({ has: page.getByText(missing, { exact: true }) })
  await undo.waitFor()
  assert.equal(await page.getByTestId('grid-bulk-bar').count(), 0)
  await undo.click()
  await page.waitForFunction(id => window.tablesFixture.writes(id).length === 2, tableId)
  assert.deepEqual(await writes(page, tableId), [
    { mode: 'delete', table: 'venues', ids: ['r-1', 'r-2'] },
    { mode: 'restore', table: 'venues', ids: ['r-2'] },
  ])
  assert.deepEqual(await page.evaluate(id => ['r-1', 'r-2'].map(rowId =>
    window.tablesFixture.row(id, rowId)?.values.name ?? null), tableId), [null, 'Gull & Lantern'])
}

export const checkPhoneDeletion = async (page, fixture, tableId) => {
  const screen = page.getByTestId('table-row-screen')
  const remove = async scenario => {
    await page.goto(`${fixture}?page=row&write=${scenario}`)
    await screen.getByTestId('row-field-town').waitFor()
    await screen.getByRole('button', { name: /^(More|More page actions)$/ }).click()
    await page.getByRole('menuitem', { name: 'Delete row', exact: true }).click()
  }
  await remove('gone')
  await screen.getByText(missing, { exact: true }).waitFor()
  await page.locator('.notification-toast').getByText(missing, { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: /Undo/ }).count(), 0)
  assert.equal(await page.getByText('1 row deleted.', { exact: true }).count(), 0)
  assert.deepEqual(await writes(page, tableId), [{ mode: 'delete', table: 'venues', ids: ['r-1'] }])

  await remove('restoreConflict')
  await page.getByTestId('table-row-list').waitFor()
  await undoDeletedRow(page).click()
  await page.getByText('Another row already has this value.', { exact: true }).waitFor()
  assert.deepEqual(await writes(page, tableId), [
    { mode: 'delete', table: 'venues', ids: ['r-1'] },
    { mode: 'restore', table: 'venues', ids: ['r-1'] },
  ])
  assert.equal(await page.evaluate(id => window.tablesFixture.row(id, 'r-1'), tableId), null)
}
