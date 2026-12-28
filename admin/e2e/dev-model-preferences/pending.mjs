import assert from 'node:assert/strict'

/** Only the Dev fixture answers this page's reads and writes. */
export const checkPendingPreferences = async (page, origin) => {
  const open = async (query = '') => {
    await page.goto(origin + '/e2e/dev-model-preferences/index.html?state=write' + query)
    await page.getByTestId('model-pref-row-1').waitFor()
    return page.evaluate(() => window.preferenceWrites.current())
  }
  const writes = () => page.evaluate(() => window.preferenceWrites.writes)
  const held = () => page.waitForFunction(() => window.preferenceWrites.writes.length === 1)
  const release = () => page.evaluate(() => window.preferenceWrites.release())
  const saved = page.getByRole('status').filter({ hasText: 'Saved automatically' })
  const displayedIds = () => page.locator('tbody[data-row-id]').evaluateAll(rows => rows.map(row => row.dataset.rowId))
  const undo = page.getByRole('button', { name: 'Undo', exact: true })

  for (const action of ['reorder', 'delete', 'reset']) {
    const { revision, rows } = await open()
    const ids = rows.map(row => row.id)
    if (action === 'reorder') {
      await page.getByRole('button', { name: 'Move row 1 down' }).click()
    } else if (action === 'delete') {
      await page.getByRole('button', { name: 'More actions for row 2' }).click()
      await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    } else {
      await page.getByTestId('dev-model-prefs-reset-btn').click()
      await page.getByTestId('dev-model-prefs-confirm-reset').click()
    }
    await held()
    if (action === 'reorder') await page.getByRole('button', { name: 'Move row 2 up' }).click()
    else await undo.click()
    assert.deepEqual(await displayedIds(), ids)
    assert.equal((await writes()).length, 1)
    await release()
    await saved.waitFor()
    const sent = await writes()
    assert.deepEqual(sent.map(body => body.expectedRevision), [revision, revision + 1], action)
    assert.deepEqual(sent[1], { expectedRevision: revision + 1, rows }, action)
    assert.deepEqual(await page.evaluate(() => window.preferenceWrites.current().rows), rows)
    assert.deepEqual(await displayedIds(), ids)
  }

  const { revision, rows } = await open('&fail=save')
  const note = index => page.getByLabel('What row ' + index + ' is good for', { exact: true })
  await note(1).fill('First draft')
  await note(1).blur()
  await held()
  await note(2).fill('Second draft')
  await note(2).blur()
  await release()
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  await retry.waitFor()
  assert.equal((await writes()).length, 1)
  await retry.click()
  await saved.waitFor()
  rows[0].notes = 'First draft'
  rows[1].notes = 'Second draft'
  const sent = await writes()
  assert.deepEqual(sent.map(body => body.expectedRevision), [revision, revision])
  assert.deepEqual(sent[1].rows, rows)
  assert.equal(await note(1).inputValue(), rows[0].notes)
  assert.equal(await note(2).inputValue(), rows[1].notes)
}
