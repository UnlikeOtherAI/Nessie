import assert from 'node:assert/strict'

const ticket = '/api/v1/tasks/10000000-0000-4000-8000-000000000006'

export const checkTicketLifecycle = async (open, context) => {
  for (const [state, action, change] of [
    ['failed', 'Restore to In progress', { status: 'in_progress' }],
    ['cancelled', 'Restore (Cancelled)', { status: 'inbox' }],
    ['archived', 'Unarchive', { archivedAt: null }],
    ['done', null],
    ['in_progress', 'Cancel task'],
    ['mirrored-readonly', null],
  ]) {
    const page = await open(context, state === 'mirrored-readonly'
      ? 'scenario=mirrored-readonly' : `scenario=lifecycle&state=${state}`)
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    await dialog.getByRole('combobox', { name: 'Labels', disabled: false }).waitFor()
    const buttons = dialog.getByRole('button', { name: /^(Restore|Unarchive|Cancel task)/ })
    assert.deepEqual(await buttons.allInnerTexts(), action ? [action] : [], `lifecycle actions for ${state}`)
    const column = dialog.getByRole('combobox', { name: 'Column', exact: true })
    if (change) {
      assert.equal(await column.count(), 0, 'a hidden ticket must return before changing columns')
      await dialog.getByRole('button', { name: action, exact: true }).click()
      await page.waitForFunction(() => window.taskDialogCalls.some(call => call.method !== 'GET'))
    } else {
      await column.waitFor()
      if (state === 'done') assert.ok(await column.isEnabled(), 'a finished ticket can move back to active work')
    }
    const writes = await page.evaluate(() => window.taskDialogCalls.filter(call => call.method !== 'GET'))
    const expected = state === 'archived'
      ? { method: 'PATCH', path: ticket, body: change }
      : { method: 'POST', path: `${ticket}/transition`, body: change }
    assert.deepEqual(writes, change ? [expected] : [], `status write for ${state}`)
    await page.close()
  }
}
