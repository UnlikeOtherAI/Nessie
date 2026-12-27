import assert from 'node:assert/strict'

// Keep the real clipboard untouched. A cancelled event means the grid took
// ownership of the copy or paste instead of letting the input handle it.
const clipboard = (field, type, text = '') => field.evaluate((element, { type, text }) => {
  const clipboardData = new DataTransfer()
  if (text) clipboardData.setData('text/plain', text)
  const event = new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData })
  element.dispatchEvent(event)
  return { intercepted: event.defaultPrevented, text: clipboardData.getData('text/plain') }
}, { type, text })

export const checkColumnRename = async (page, fixture, tableId) => {
  await page.goto(`${fixture}?page=table`)
  const grid = page.getByRole('grid', { name: 'Rows of Venues', exact: true })
  const selected = grid.locator('[role="gridcell"][data-row="0"][data-col="0"]')
  await selected.click()
  assert.deepEqual(await clipboard(grid, 'copy'), { intercepted: true, text: 'The Copper Kettle' })
  const header = grid.getByRole('columnheader')
  const town = header.getByRole('button', { name: 'Town', exact: true })
  await town.click()
  const field = header.getByRole('textbox', { name: 'Rename the column Town', exact: true })
  await field.selectText()
  assert.deepEqual(await clipboard(field, 'copy'), { intercepted: false, text: '' })
  assert.deepEqual(await clipboard(field, 'paste', 'District'), { intercepted: false, text: 'District' })
  await field.press('Backspace')
  assert.equal(await field.inputValue(), '')
  await field.pressSequentially('District')
  await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await field.inputValue(), 'District')
  await field.press('Escape')
  await town.waitFor()
  await town.click()
  assert.equal(await field.inputValue(), 'Town')
  await field.selectText()
  await field.pressSequentially('City')
  await field.press('Enter')
  await header.getByRole('button', { name: 'City', exact: true }).waitFor()
  assert.equal(await page.getByTestId('cell-editor').count(), 0)
  await selected.getByText('The Copper Kettle', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(id => window.tablesFixture.writes(id), tableId), [])
}
