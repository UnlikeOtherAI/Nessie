import assert from 'node:assert/strict'

export const trackLabelFocus = input => input.evaluate(node => {
  const identify = el => el && [el.tagName, el.getAttribute?.('role'), el.id, el.className]
  const field = node.closest('.admin-token-input-wrap')
  const form = node.form
  const dialog = node.closest('[role="dialog"]')
  const events = []
  const record = event => events.push([event.type, identify(event.target), identify(event.relatedTarget)])
  document.addEventListener('focusin', record, true)
  document.addEventListener('focusout', record, true)
  window.labelFocus = () => ({
    events, original: node.isConnected, active: identify(document.activeElement),
    field: field?.isConnected, form: form?.isConnected, dialog: dialog?.isConnected,
    boards: window.taskDialogCalls.filter(call => call.method === 'GET' && call.path.endsWith('/boards')).length,
  })
  return document.activeElement === node
})

export const checkLabelFocusTransfer = async (open, context) => {
  for (const move of ['stay', 'leave']) {
    const page = await open(context, 'scenario=details&labels=hold')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    const { input, list } = await openTicketLabels(page, dialog)
    const title = dialog.getByRole('textbox', { name: 'Title' })
    await page.keyboard.type('New on board')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => typeof window.releaseLabel === 'function')
    if (move === 'leave') {
      // The shared overlay consumes the first outside press to dismiss the list.
      await title.click()
      await list.waitFor({ state: 'hidden' })
      await title.click()
    } else await page.keyboard.type(' later')
    await page.evaluate(() => window.releaseLabel())
    await dialog.getByRole('button', { name: 'Remove New on board', exact: true }).waitFor()
    await page.waitForFunction(() => window.taskDialogCalls.some(call => call.method === 'PATCH' && call.body?.labelIds))
    const target = move === 'leave' ? title : input
    assert.ok(await target.evaluate(node => document.activeElement === node), `delayed create: ${move}`)
    assert.equal(await input.getAttribute('aria-expanded'), move === 'leave' ? 'false' : 'true')
    assert.equal(await input.inputValue(), move === 'leave' ? '' : 'New on board later')
    await page.close()
  }
}

// Details paints before its home board is resolved. A raw focus() succeeds
// even on a disabled input, leaving the picker closed and the labels unread.
export const openTicketLabels = async (page, dialog) => {
  const input = dialog.getByRole('combobox', { name: 'Labels', exact: true, disabled: false })
  const list = page.getByRole('listbox', { name: 'Labels', exact: true })
  const options = list.getByRole('option')
  try {
    await input.click()
    await list.waitFor()
    await options.nth(6).waitFor()
    assert.equal(await options.count(), 7, "every label of the ticket's board is listed")
    assert.deepEqual(await options.locator('.admin-label-pill-name').allTextContents(),
      ['Bug', 'Frontend', 'Performance', 'Design', 'Backend', 'Needs review', 'Customer'])
    assert.deepEqual(await options.evaluateAll(rows => rows.map(row => row.getAttribute('aria-selected'))),
      ['true', 'true', 'true', 'true', 'false', 'false', 'false'], 'only the four chosen labels come first')
    assert.ok(await input.evaluate(node => document.activeElement === node), 'Labels has keyboard focus')
  } catch (cause) {
    const state = await page.evaluate(() => ({
      inputs: Array.from(document.querySelectorAll('input[aria-label="Labels"]'), node => ({
        disabled: node.matches(':disabled'), focused: document.activeElement === node,
        expanded: node.getAttribute('aria-expanded'), hidden: !!node.closest('[aria-hidden="true"], [inert]'),
      })),
      lists: Array.from(document.querySelectorAll('[role="listbox"]'), node => ({
        name: node.getAttribute('aria-label'), text: node.textContent, hidden: !!node.closest('[aria-hidden="true"], [inert]'),
      })),
      reads: window.taskDialogCalls.filter(call => call.method === 'GET' && /\/(boards|labels)$/.test(call.path)),
    }))
    throw new Error(`Could not open ticket labels. ${JSON.stringify(state)}`, { cause })
  }
  return { input, list, options }
}

export const checkLabelRecovery = async (open, context) => {
  const page = await open(context, 'scenario=ticket&labels=retry')
  const dialog = page.getByRole('dialog', { name: 'New task' })
  const labels = dialog.getByRole('combobox', { name: 'Labels', disabled: false })
  const list = page.getByRole('listbox', { name: 'Labels' })
  await page.locator('[data-ticket-team]').waitFor({ state: 'attached' })
  await labels.evaluate(input => {
    if (input.disabled || document.activeElement === input) throw new Error('Expected a cold, usable label field')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'ack')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const failure = dialog.getByRole('alert').filter({ hasText: 'Could not load labels.' })
  await failure.waitFor()
  await list.waitFor()
  assert.equal(await list.getByRole('option').count(), 0)
  await labels.press('Enter')
  await labels.press('Escape')
  await failure.getByRole('button', { name: 'Retry' }).click()
  await failure.waitFor({ state: 'detached' })
  await labels.press('ArrowDown')
  await list.getByRole('option', { name: 'Backend', exact: true }).waitFor()
  assert.equal(await labels.inputValue(), 'ack', 'Retry kept the original search')
  await list.getByRole('option', { name: 'Create label “ack”' }).waitFor()
  await labels.fill('backend')
  await list.getByRole('option', { name: 'Create label “ack”' }).waitFor({ state: 'detached' })
  assert.equal(await list.getByRole('option').count(), 1)
  await labels.press('Enter')
  await dialog.getByRole('button', { name: 'Remove Backend', exact: true }).waitFor()
  const calls = await page.evaluate(() => window.taskDialogCalls.filter(call => call.path.endsWith('/labels')))
  assert.deepEqual(calls.map(call => call.method), ['GET', 'GET'], 'Enter never posted a duplicate')
  await page.close()
}

export const checkSourceLabels = async (open, context) => {
  for (const scenario of ['mirrored-readonly', 'details']) {
    const page = await open(context, `scenario=${scenario}&labels=foreign`)
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    const { input, list } = await openTicketLabels(page, dialog)
    const option = name => list.getByRole('option', { name, exact: true })
    const readOnly = scenario === 'mirrored-readonly'
    assert.equal(await option('Bug').getAttribute('aria-disabled'), readOnly ? 'true' : null)
    assert.equal(await option('Backend').getAttribute('aria-disabled'), null)
    assert.equal(await option('Customer').getAttribute('aria-disabled'), 'true')
    assert.equal(await option('Customer').getAttribute('title'), 'Jira owns this label')
    await input.fill('Customer')
    await input.press('Enter')
    assert.equal(await option('Customer').getAttribute('aria-selected'), 'false')
    await input.fill('Late import')
    await option('Create label “Late import”').waitFor()
    await input.press('Enter')
    await page.getByRole('alert').filter({ hasText: 'Jira owns this label' }).waitFor()
    assert.equal(await option('Late import').getAttribute('aria-disabled'), 'true')
    await input.fill('Backend')
    await input.press('Enter')
    await dialog.getByRole('button', { name: 'Remove Backend' }).waitFor()
    await page.waitForFunction(() => window.taskDialogCalls.some(call => call.method === 'PATCH' && call.body?.labelIds))
    const updates = await page.evaluate(() => window.taskDialogCalls
      .filter(call => call.method === 'PATCH' && call.body?.labelIds).map(call => call.body.labelIds))
    const expected = [1, 2, 3, 4, 5].map(n => `50000000-0000-4000-8000-00000000000${n}`)
    assert.deepEqual(updates, [expected], 'only the local choice changed, keeping both source labels')
    await page.close()
  }
}
