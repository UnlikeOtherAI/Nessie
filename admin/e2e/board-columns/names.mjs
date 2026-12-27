import assert from 'node:assert/strict'
import { uuid } from './fixtures.mjs'

const rename = (request, name) => request.method() === 'PATCH' && request.postDataJSON()?.name === name
const written = (page, name) => page.waitForResponse(response => response.ok() && rename(response.request(), name))
const handle = (page, name) => page.getByRole('button', { name: `Reorder ${name}`, exact: true })

export const exerciseBoardNames = async (page, fixture, selectTab) => {
  const { board, writes } = fixture
  const before = writes.length
  const field = page.getByRole('textbox', { name: 'Column name', exact: true }).last()
  await handle(page, 'Ready to ship').waitFor()
  const newColumn = page.getByRole('textbox', { name: 'New column name', exact: true })
  const large = '🧭'.repeat(40) + 'x'
  await newColumn.fill(large)
  assert.equal(await page.getByRole('button', { name: 'Add column', exact: true }).isDisabled(), true)
  assert.equal(await newColumn.getAttribute('aria-invalid'), 'true')
  await newColumn.clear()
  await field.fill('Do not send')
  await field.fill('   ')
  await field.press('Enter')
  await page.getByRole('alert').filter({ hasText: 'Column name is required.' }).waitFor()
  assert.equal(await field.inputValue(), 'Ready to ship')
  await field.fill(large)
  await field.blur()
  await page.getByRole('alert').filter({ hasText: 'Use 80 characters or fewer.' }).waitFor()
  assert.equal(await field.inputValue(), large, 'never silently truncate a pasted name')
  const errorId = await field.getAttribute('aria-describedby')
  assert.equal(errorId, `board-column-name-${uuid(6)}-error`)

  // No blur. Saving on a pause must keep focus and the spaces needed to type the next word.
  await Promise.all([written(page, 'Packing'), field.fill('Packing ')])
  await handle(page, 'Packing').waitFor()
  assert.equal(await field.evaluate(element => element === document.activeElement), true)
  assert.equal(await field.inputValue(), 'Packing ')
  await field.blur()
  assert.equal(await field.inputValue(), 'Packing')
  assert.deepEqual(writes.slice(before), [{ id: uuid(6), name: 'Packing' }])

  fixture.rejectNextRename()
  await field.fill('Dispatch')
  await field.press('Enter')
  const failure = page.getByRole('alert').filter({ hasText: 'Could not rename column' })
  await failure.waitFor()
  assert.equal(await field.inputValue(), 'Packing')
  await failure.getByRole('button', { name: 'Retry' }).click()
  await handle(page, 'Dispatch').waitFor()
  assert.equal(await field.inputValue(), 'Dispatch')

  // Undo while the prior name is still in flight, then supersede a refused rename.
  for (const [pending, next, refused] of [['Sent', 'Dispatch', false], ['Stale', 'Delivered', true]]) {
    if (refused) fixture.rejectNextRename()
    const release = fixture.holdNextRename()
    try {
      await field.fill(pending)
      await Promise.all([page.waitForRequest(request => rename(request, pending)), field.press('Enter')])
      await field.fill(next)
      await field.blur()
    } catch (error) {
      release()
      throw error
    }
    await Promise.all([written(page, next), release()])
    await handle(page, next).waitFor()
    assert.equal(await field.inputValue(), next)
    assert.equal(await failure.count(), 0)
  }
  await page.reload()
  await handle(page, 'Delivered').waitFor()
  assert.equal(await field.inputValue(), 'Delivered')
  assert.deepEqual(writes.slice(before), [
    'Packing', 'Dispatch', 'Dispatch', 'Sent', 'Dispatch', 'Stale', 'Delivered',
  ].map(name => ({ id: uuid(6), name })))

  const beforeBoard = writes.length
  await selectTab(page, 'General')
  const title = page.getByRole('textbox', { name: 'Board name' })
  await title.fill(' ')
  await title.blur()
  await page.getByRole('alert').filter({ hasText: 'Board name is required.' }).waitFor()
  assert.equal(await title.inputValue(), 'Main board')
  await title.fill('x'.repeat(121))
  await title.press('Enter')
  await page.getByRole('alert').filter({ hasText: 'Use 120 characters or fewer.' }).waitFor()
  await title.fill(' New deliveries ')
  await Promise.all([written(page, 'New deliveries'), title.press('Enter')])
  assert.equal(await title.inputValue(), 'New deliveries')
  await page.reload()
  await title.waitFor()
  assert.equal(await title.inputValue(), 'New deliveries')
  assert.deepEqual(writes.slice(beforeBoard), [{ id: board.id, name: 'New deliveries' }])
}
