import assert from 'node:assert/strict'

import { ADMIN_URL } from '../navigation/lib/config.mjs'

/**
 * Epics in the ticket-dialog suite (docs/standards/ticket-types-and-epics.md
 * → "The ticket dialog"), at 1280 and 390 px, over `epics-fixture.tsx`:
 *
 * - `epic`: an epic's *Tickets in this epic* between Documents and
 *   Attachments, with its progress in the heading and no Epic field of its
 *   own; 25 tickets, then *Show more tickets*; *Add existing…* offering the
 *   board's tickets in no epic, narrowed by text, and writing the one picked
 *   at once; *Remove from epic*; and *Add ticket*, which steps the dialog to
 *   a new ticket with the epic preset and back to the epic when it is made.
 *   Shots 45–47.
 * - `child`: one of its tickets — the Epic field after Type naming its epic,
 *   the board's epics open first with a cancelled one shown but not offered,
 *   *Open epic* pushing the epic's own dialog and Back popping to the ticket,
 *   and a refusal worded beside the field. Shots 48–49.
 */

const EPIC = 'e0000000-0000-4000-8000-000000000001'
const SEARCH_EPIC = 'e0000000-0000-4000-8000-000000000002'
const MOVED_EPIC = 'e0000000-0000-4000-8000-000000000003'
const CLOSED_EPIC = 'e0000000-0000-4000-8000-000000000004'
const CHILD = 'e1000000-0000-4000-8000-000000000001'
const FREE = 'e2000000-0000-4000-8000-000000000001'

const open = async (context, scenario) => {
  const page = await context.newPage()
  await page.addInitScript(() => {
    localStorage.setItem('epic-proof:other-draft', 'kept')
    sessionStorage.setItem('epic-proof:other-tab-state', 'kept')
  })
  await page.goto(`${ADMIN_URL}/e2e/task-dialog/epics.html?scenario=${scenario}`)
  await page.locator('[data-ready="true"]').waitFor()
  assert.deepEqual(await page.evaluate(() => [
    localStorage.getItem('epic-proof:other-draft'), sessionStorage.getItem('epic-proof:other-tab-state'),
  ]), ['kept', 'kept'])
  return page
}

const box = async (locator) => {
  const found = await locator.boundingBox()
  assert.ok(found, 'element is laid out')
  return found
}

/** Wait for the fixture to record a write, and say what it did record when none came. */
const waitForWrite = async (page, method, path) => {
  for (let tries = 0; tries < 50; tries += 1) {
    const found = (await page.evaluate(() => window.epicsFixture.calls))
      .filter((call) => call.method === method && call.path === path).at(-1)
    if (found) return found
    await page.waitForTimeout(100)
  }
  const writes = (await page.evaluate(() => window.epicsFixture.calls)).filter((call) => call.method !== 'GET')
  throw new Error(`no ${method} ${path}; the fixture saw ${JSON.stringify(writes)}`)
}

const optionTexts = (list) => list.getByRole('option').evaluateAll((options) => options.map((option) => ({
  disabled: option.disabled,
  title: option.querySelector('.truncate')?.textContent?.trim(),
})))

const ticketIds = rows => rows.evaluateAll(elements => elements.map(row => row.dataset.taskEpicTicket))

const epicProofs = async ({ context, settled, shot, width }) => {
  const page = await open(context, 'epic&holdSearch=refund')
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  await dialog.waitFor()
  const section = dialog.locator('[data-task-epic-children]')
  await section.getByText('Tickets in this epic · 12 of 30 done').waitFor()
  assert.equal(await dialog.locator('[data-task-epic-field]').count(), 0, 'an epic is in no epic: no Epic field')

  // Between Documents and Attachments, in the description's column.
  const documents = await box(dialog.getByTestId('task-documents'))
  const own = await box(section)
  const attachments = await box(dialog.getByTestId('task-attachments'))
  assert.ok(Math.abs(own.x - documents.x) < 2, 'the section is in the left column, with Documents')
  assert.ok(own.y >= documents.y + documents.height - 1, 'after Documents')
  assert.ok(attachments.y >= own.y + own.height - 1, 'before Attachments')

  const rows = section.locator('[data-task-epic-ticket]')
  const more = section.getByRole('button', { name: 'Show more tickets' })
  await rows.nth(24).waitFor()
  assert.equal(await rows.count(), 25, 'one page of 25')
  await more.click()
  await rows.nth(29).waitFor()
  assert.equal(await rows.count(), 30)
  assert.equal(await more.count(), 0, 'no page after the last')
  const original = await ticketIds(rows)
  assert.equal(new Set(original).size, 30, 'the two pages contain distinct tickets')
  // A ticket row opens that ticket, and says where it is.
  const first = section.locator(`[data-task-epic-ticket="${CHILD}"]`)
  assert.equal(await first.getByRole('link').getAttribute('href'), `/projects/10000000-0000-4000-8000-000000000002/board?task=${CHILD}`)
  assert.match(await first.innerText(), /Card form\s+Done/)
  // The heading at the top of the dialog's scroll, so the shot shows it with the first rows.
  await section.evaluate((node) => node.scrollIntoView({ block: 'start' }))
  await settled(page)
  await page.screenshot({ path: shot(`45-epic-tickets-${width}.png`) })

  // Add existing…: the board's tickets in no epic, narrowed by text, written at once.
  await section.getByRole('button', { name: 'Add existing…' }).click()
  const picker = page.getByRole('listbox', { name: 'Add existing…' })
  await picker.locator(`[data-ticket-option="${FREE}"]`).waitFor()
  assert.deepEqual((await optionTexts(picker)).map((option) => option.title).sort(), ['Receipts email', 'Refund flow'])
  const search = page.getByRole('textbox', { name: 'Search by title or number…' })
  await search.fill('r')
  await picker.getByText('Type at least two characters to search.').waitFor()
  await search.press('Enter')
  await search.fill('refund')
  await search.press('Enter')
  await page.waitForFunction(() => window.epicsFixture.searchPending)
  assert.deepEqual(await optionTexts(picker), [], 'previous results cannot be picked during a new search')
  await search.press('Enter')
  assert.equal(await picker.isVisible(), true)
  assert.equal(await page.evaluate(() => window.epicsFixture.calls.some((call) => call.method === 'PATCH')), false)
  await page.evaluate(() => window.epicsFixture.releaseSearch())
  await picker.locator(`[data-ticket-option="${FREE}"]`).waitFor()
  assert.deepEqual((await optionTexts(picker)).map((option) => option.title), ['Refund flow'])
  await settled(page)
  await page.screenshot({ path: shot(`46-epic-add-existing-${width}.png`) })
  await picker.locator(`[data-ticket-option="${FREE}"]`).click()
  assert.deepEqual((await waitForWrite(page, 'PATCH', `/api/v1/tasks/${FREE}`)).body, { parentTaskId: EPIC })
  await section.getByText('Tickets in this epic · 12 of 31 done').waitFor()
  // Both pages are already loaded. Invalidation refreshes both, and 31 still fits two pages.
  await rows.nth(30).getByText('Refund flow', { exact: true }).waitFor()
  assert.deepEqual(await ticketIds(rows), [...original, FREE], 'adding keeps both pages in order')
  assert.equal(await more.count(), 0)

  // Remove from epic: that ticket, at once; the epic's own draft is untouched.
  await section.getByRole('button', { name: 'Remove “Card form” from this epic' }).click()
  assert.deepEqual((await waitForWrite(page, 'PATCH', `/api/v1/tasks/${CHILD}`)).body, { parentTaskId: null })
  await first.waitFor({ state: 'detached' })
  await section.getByText('Tickets in this epic · 11 of 30 done').waitFor()
  const remaining = [...original.filter(id => id !== CHILD), FREE]
  assert.deepEqual(await ticketIds(rows), remaining, 'removing from page one keeps every other ticket')
  assert.equal(await more.count(), 0)
  assert.equal(
    (await page.evaluate(() => window.epicsFixture.calls)).filter((call) => call.method === 'PATCH' && call.path.endsWith(EPIC)).length,
    0,
    'nothing was written to the epic itself',
  )

  // Add ticket: this dialog steps to a new ticket of the epic, and back when it is made.
  const budget = dialog.getByRole('spinbutton', { name: 'Budget' })
  await budget.waitFor()
  await section.getByRole('button', { name: 'Add ticket' }).click()
  const create = page.getByRole('dialog', { name: 'New task' })
  await create.waitFor()
  await create.locator('[data-task-epic-field] [data-task-epic-value]').getByText('Payments revamp').waitFor()
  await create.getByRole('textbox', { name: 'Title' }).fill('Refund receipts')
  await settled(page)
  assert.equal(await create.getByRole('spinbutton', { name: 'Budget' }).count(), 0,
    'a new ticket cannot accept custom fields even with the project fields already cached')
  await page.screenshot({ path: shot(`47-epic-add-ticket-${width}.png`) })
  await create.getByRole('button', { name: 'Create task' }).click()
  const created = await waitForWrite(page, 'POST', '/api/v1/tasks')
  assert.equal(created.body.parentTaskId, EPIC, 'the new ticket is created in the epic')
  assert.equal('fieldValues' in created.body, false)
  assert.equal('columnId' in created.body, false)
  await section.getByText('Tickets in this epic · 11 of 31 done').waitFor()
  await rows.nth(30).getByText('Refund receipts', { exact: true }).waitFor()
  const afterCreate = await ticketIds(rows)
  assert.deepEqual(afterCreate.slice(0, -1), remaining, 'returning from creation keeps the expanded epic')
  assert.ok(afterCreate[30] && !original.includes(afterCreate[30]) && afterCreate[30] !== FREE)
  assert.equal(await more.count(), 0)
  await budget.fill('125')
  const saved = await waitForWrite(page, 'PATCH', `/api/v1/tasks/${EPIC}`)
  assert.deepEqual(saved.body.fieldValues, { 'e4000000-0000-4000-8000-000000000001': 125 })
  await page.close()
}

const unconfirmedCreate = async (context) => {
  for (const receipt of ['lost', 'incomplete']) {
    const page = await open(context, `epic&create=${receipt}&holdCreate`)
    const section = page.locator('[data-task-epic-children]')
    const add = section.getByRole('button', { name: 'Add ticket' })
    await section.getByText('Tickets in this epic · 12 of 30 done').waitFor()
    await add.click()
    const create = page.getByRole('dialog', { name: 'New task' })
    const title = create.getByRole('textbox', { name: 'Title' })
    const excerpt = create.getByRole('textbox', { name: 'Excerpt' })
    const deadline = create.getByLabel('Deadline')
    const urgent = create.getByRole('radio', { name: 'Urgent' })
    const picker = create.getByRole('button', { name: 'Priority', exact: true })
    const priority = urgent.or(picker)
    const selected = urgent.and(create.locator('[aria-checked="true"]')).or(picker.filter({ hasText: 'Urgent' }))
    const close = create.locator('form').getByRole('button', { name: 'Close', exact: true })
    const submit = create.getByRole('button', { name: 'Create task' })
    const name = `Check ${receipt} receipt`
    await title.fill(name)
    await excerpt.fill('Confirm the original request.')
    await deadline.fill('2027-01-28')
    if (await picker.isVisible()) {
      await picker.click()
      await page.getByRole('option', { name: 'Urgent' }).click()
    } else await urgent.click()
    await selected.waitFor()
    await submit.click()
    await page.waitForFunction(() => window.epicsFixture.createPending)
    await create.locator('button[type="submit"]:disabled').waitFor()
    for (const control of [title, excerpt, deadline, priority, close, submit]) assert.ok(await control.isDisabled())
    await page.keyboard.press('Escape')
    assert.ok(await create.isVisible())
    await page.evaluate(() => window.epicsFixture.releaseCreate())
    await create.getByRole('alert').filter({
      hasText: 'We couldn’t confirm whether the ticket was created. Check the board before trying again.',
    }).waitFor()
    for (const control of [title, excerpt, deadline, priority, close, submit]) assert.ok(await control.isEnabled())
    assert.equal(await title.inputValue(), name)
    assert.equal(await excerpt.inputValue(), 'Confirm the original request.')
    assert.equal(await deadline.inputValue(), '2027-01-28')
    await selected.waitFor()
    await close.click()
    await section.getByText('Tickets in this epic · 12 of 31 done').waitFor()
    await section.getByRole('button', { name: 'Show more tickets' }).click()
    await section.getByText(name, { exact: true }).waitFor()
    assert.ok(await page.evaluate(path => window.epicsFixture.calls.some(call =>
      call.method === 'GET' && call.path === path), `/api/v1/tasks/${EPIC}/live-verification`))
    assert.equal(await page.getByRole('heading', { name: 'Live verification', exact: true }).count(), 0)
    assert.equal(await page.getByText('verification.help.undefined', { exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Check again', exact: true }).count(), 0)
    await add.click()
    await create.locator('[data-task-epic-field] [data-task-epic-value]').getByText('Payments revamp').waitFor()
    assert.equal(await title.inputValue(), name, 'leaving to check the epic preserved the draft')
    assert.equal(await excerpt.inputValue(), 'Confirm the original request.')
    assert.equal(await deadline.inputValue(), '2027-01-28')
    await selected.waitFor()
    const posts = await page.evaluate(() => window.epicsFixture.calls.filter(call =>
      call.method === 'POST' && call.path === '/api/v1/tasks'))
    assert.deepEqual(posts.map(({ body }) => [body.parentTaskId, body.title]), [[EPIC, name]])
    assert.equal(posts[0].body.purpose, 'Confirm the original request.')
    assert.equal(posts[0].body.priority, 'urgent')
    await page.close()
  }
}

const retryEpicPages = async (context) => {
  for (const scenario of ['epic-retry', 'epic-denied']) {
    const page = await open(context, scenario)
    const section = page.locator('[data-task-epic-children]')
    const rows = section.locator('[data-task-epic-ticket]')
    const retry = section.getByRole('button', { name: 'Retry', exact: true })
    const more = section.getByRole('button', { name: 'Show more tickets' })
    if (scenario === 'epic-retry') {
      await retry.click()
    }
    await rows.nth(24).waitFor()
    await more.click()
    await retry.waitFor()
    assert.equal(await more.count(), 0, 'only Retry is offered for the failed page')
    assert.equal(await rows.count(), scenario === 'epic-denied' ? 0 : 25)
    await retry.click()
    await retry.waitFor({ state: 'detached' })
    await rows.nth(scenario === 'epic-denied' ? 24 : 29).waitFor()
    const ids = await rows.evaluateAll((nodes) => nodes.map((node) => node.dataset.taskEpicTicket))
    assert.equal(ids.length, scenario === 'epic-denied' ? 25 : 30)
    assert.equal(new Set(ids).size, ids.length, 'retry does not duplicate the first page')
    await page.close()
  }
}

const childProofs = async ({ context, settled, shot, width }) => {
  const page = await open(context, 'child')
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  const field = dialog.locator('[data-task-epic-field]')
  await field.locator('[data-task-epic-value]').getByText('Payments revamp').waitFor()
  await field.locator('.admin-type-mark[aria-label="Epic"]').waitFor()
  const type = await box(dialog.getByRole('button', { name: 'Type' }))
  assert.ok((await box(field)).y > type.y, 'Epic follows Type')
  await settled(page)
  await dialog.screenshot({ path: shot(`48-child-epic-field-${width}.png`) })

  // The board's epics, open ones first; a cancelled one is shown but not offered.
  const epicPicker = field.getByRole('button', { name: 'Epic', exact: true })
  // Let the title lose focus before activating a control in the phone dialog.
  await epicPicker.focus()
  await epicPicker.press('Enter')
  const list = page.getByRole('listbox', { name: 'Epic' })
  await list.locator(`[data-ticket-option="${SEARCH_EPIC}"]`).waitFor()
  assert.deepEqual(await optionTexts(list), [
    { disabled: false, title: 'Payments revamp' },
    { disabled: false, title: 'Search revamp' },
    { disabled: false, title: 'Onboarding revamp' },
    { disabled: true, title: 'Old checkout' },
    { disabled: false, title: 'No epic' },
  ])
  assert.equal(await list.locator(`[data-ticket-option="${CLOSED_EPIC}"]`).getAttribute('title'),
    'This epic is closed, so it takes no new tickets.')
  const search = page.getByRole('textbox', { name: 'Search by title or number…' })
  await search.fill('no matching epic')
  await list.getByText('No tickets match.').waitFor()
  await search.press('Enter')
  assert.equal(await list.isVisible(), true, 'Enter on no matches does not choose No epic')
  assert.equal(await page.evaluate(() => window.epicsFixture.calls.some((call) => call.method === 'PATCH')), false)
  await page.keyboard.press('Escape')
  await list.waitFor({ state: 'detached' })

  // Open epic pushes the epic's own dialog; Back pops to the ticket.
  await field.getByRole('link', { name: 'Open epic' }).click()
  await page.waitForFunction((epic) => window.epicsFixture.address().includes(epic), EPIC)
  await page.getByRole('dialog', { name: 'Task details' }).locator('[data-task-epic-children]').waitFor()
  await page.evaluate(() => window.epicsFixture.back())
  await page.getByRole('dialog', { name: 'Task details' }).locator('[data-task-epic-field]').waitFor()
  assert.ok((await page.evaluate(() => window.epicsFixture.address())).includes(CHILD), 'Back returned to the ticket')

  // An epic that moved board meanwhile: the pick is saved as it is made, and
  // the refusal is said beside the field, which goes back to the stored epic.
  await epicPicker.getByText('Payments revamp', { exact: true }).waitFor()
  await epicPicker.focus()
  await epicPicker.press('Enter')
  await page.getByRole('listbox', { name: 'Epic' }).locator(`[data-ticket-option="${MOVED_EPIC}"]`).click()
  const saved = await waitForWrite(page, 'PATCH', `/api/v1/tasks/${CHILD}`)
  assert.equal(saved.body.parentTaskId, MOVED_EPIC, 'the pick posts the chosen epic')
  assert.ok(!('typeId' in saved.body) && !('labelIds' in saved.body), 'and no type or labels it did not change')
  await field.getByRole('alert')
    .getByText('That epic is on another board. A ticket can only be in an epic on its own board.').waitFor()
  await field.scrollIntoViewIfNeeded()
  await settled(page)
  await page.screenshot({ path: shot(`49-child-epic-refused-${width}.png`) })
  await page.close()
}

const closedEpicProofs = async (context) => {
  for (const state of ['failed', 'cancelled', 'archived', 'done']) {
    const page = await open(context, `epic&epicState=${state}`)
    const section = page.locator('[data-task-epic-children]')
    const card = section.locator(`[data-task-epic-ticket="${CHILD}"]`)
    await card.getByRole('link').waitFor()
    const acceptsTickets = state === 'done'
    for (const name of ['Add ticket', 'Add existing…']) {
      assert.equal(await section.getByRole('button', { name, exact: true }).count(), acceptsTickets ? 1 : 0, state)
    }
    assert.equal(await card.getByRole('button', { name: 'Move Card form down', exact: true }).count(), acceptsTickets ? 1 : 0)
    await card.locator('[data-task-epic-remove]').click()
    assert.deepEqual((await waitForWrite(page, 'PATCH', `/api/v1/tasks/${CHILD}`)).body, { parentTaskId: null })
    await card.waitFor({ state: 'detached' })
    await page.close()
  }
}

const reorderProofs = async (context) => {
  const page = await open(context, 'epic&epicState=done&reorder=retry')
  const section = page.locator('[data-task-epic-children]')
  const rows = section.locator('[data-task-epic-ticket]')
  const move = name => section.getByRole('button', { name, exact: true })
  const titleAt = (index, title) => rows.nth(index).getByText(title, { exact: true }).waitFor()
  await titleAt(0, 'Card form')
  assert.equal(await move('Move Card form up').isDisabled(), true)
  await move('Move Card form down').click()
  await rows.first().getByRole('alert').waitFor()
  assert.equal(await rows.nth(1).getByRole('alert').count(), 0, 'report on the row that requested the move')
  await move('Move Card form down').press('Enter')
  await titleAt(1, 'Card form')
  await titleAt(0, 'Payments step 2')
  assert.equal(await rows.getByRole('alert').count(), 0)
  await move('Move Card form up').click()
  await titleAt(0, 'Card form')
  assert.equal(await move('Move Payments step 25 down').isDisabled(), true)
  await section.getByRole('button', { name: 'Show more tickets' }).click()
  await titleAt(29, 'Payments step 30')
  await move('Move Payments step 25 down').click()
  await titleAt(24, 'Payments step 26')
  await titleAt(25, 'Payments step 25')
  await titleAt(29, 'Payments step 30')
  const ids = await ticketIds(rows)
  assert.equal(new Set(ids).size, 30)
  const moves = (await page.evaluate(() => window.epicsFixture.calls)).filter(call => call.method !== 'GET')
  assert.equal(moves.length, 4)
  assert.deepEqual(moves[0], moves[1])
  assert.deepEqual(moves[3], {
    method: 'POST', path: `/api/v1/tasks/${ids[24]}/group`, body: { parentTaskId: EPIC, beforeTaskId: ids[25] },
  })
  await page.close()
}

const dependencyProofs = async (context) => {
  const page = await open(context, 'child&dependencies=retry&retrySearch=refund')
  const section = page.locator('[data-task-dependencies]')
  const add = section.getByRole('button', { name: 'Add dependency' })
  await section.getByText('Could not load the dependencies.', { exact: false }).waitFor()
  assert.ok(await add.isDisabled())
  await section.getByRole('button', { name: 'Retry' }).click()
  await add.click()
  const list = page.getByRole('listbox', { name: 'Add dependency' })
  await list.getByRole('option').first().waitFor()
  assert.equal(await list.locator(`[data-ticket-option="${CHILD}"]`).count(), 0)
  const search = page.getByRole('textbox', { name: 'Search by title or number…' })
  await search.fill('r')
  await list.getByText('Type at least two characters to search.').waitFor()
  await search.fill('2')
  await list.locator(`[data-ticket-option="${SEARCH_EPIC}"]`).waitFor()
  assert.match(await list.locator('[data-ticket-option-facts]').innerText(), /To do/)
  assert.equal(await list.getByRole('option').count(), 1)
  await search.fill('refund')
  const picker = page.getByRole('dialog', { name: 'Add dependency', exact: true })
  await picker.getByRole('alert').filter({ hasText: 'Could not load tickets.' }).waitFor()
  assert.equal(await list.getByRole('option').count(), 0)
  await picker.getByRole('button', { name: 'Retry' }).press('Enter')
  await list.locator(`[data-ticket-option="${FREE}"]`).waitFor()
  assert.equal(await search.inputValue(), 'refund')
  const requests = await page.evaluate(() => window.epicsFixture.calls.filter(({ method, path }) =>
    method === 'GET' && new URL(path, location.origin).searchParams.get('query') === 'refund'))
  assert.equal(requests.length, 2)
  assert.equal(requests[0].path, requests[1].path)
  assert.equal(new URL(requests[0].path, page.url()).searchParams.get('includeColumn'), 'true')
  const facts = await list.locator(`[data-ticket-option="${FREE}"] [data-ticket-option-facts]`).innerText()
  assert.match(facts, /To do/)
  assert.doesNotMatch(facts, /Inbox|Stored default/)
  assert.ok(await search.evaluate((input) => document.activeElement === input))
  await list.locator(`[data-ticket-option="${FREE}"]`).click()
  const path = `/api/v1/tasks/${CHILD}/dependencies`
  assert.deepEqual((await waitForWrite(page, 'POST', path)).body, { dependsOnTaskIds: [FREE] })
  const refund = section.locator(`[data-task-dependency="${FREE}"]`)
  assert.match(await refund.getByRole('link').innerText(), /To do/)
  await refund.getByRole('link').click()
  await section.locator('[data-task-blocking]').getByText('Card form').waitFor()
  await add.click()
  const circle = list.locator(`[data-ticket-option="${CHILD}"]`)
  await circle.getByText('Already waits for this ticket', { exact: false }).waitFor()
  assert.ok(await circle.isDisabled())
  await search.press('Escape')
  await list.waitFor({ state: 'detached' })
  await page.evaluate(() => window.epicsFixture.back())
  await refund.locator('[data-task-dependency-remove]').click()
  await waitForWrite(page, 'DELETE', `${path}/${FREE}`)
  await section.getByText('This ticket depends on no other tickets.').waitFor()
  assert.equal(await page.evaluate(() => window.epicsFixture.calls.some(call => call.method === 'PATCH')), false)
  await page.close()
}

const dependencyRefusal = async (context) => {
  const page = await open(context, 'child&dependencyWrite=retry&holdDependency')
  const section = page.locator('[data-task-dependencies]')
  const trigger = section.getByRole('button', { name: 'Add dependency' })
  await trigger.click()
  const picker = page.getByRole('dialog', { name: 'Add dependency', exact: true })
  const search = picker.getByRole('textbox', { name: 'Search by title or number…' })
  const option = picker.locator(`[data-ticket-option="${FREE}"]`)
  const linked = section.locator(`[data-task-dependency="${FREE}"]`)
  const writes = () => page.evaluate(() => window.epicsFixture.calls.filter(call => call.method === 'POST'))
  const expected = { method: 'POST', path: `/api/v1/tasks/${CHILD}/dependencies`, body: { dependsOnTaskIds: [FREE] } }
  await search.fill('refund')
  await option.click()
  await page.waitForFunction(() => window.epicsFixture.dependencyPending)
  assert.ok(await option.isDisabled())
  await search.press('Enter')
  assert.deepEqual(await writes(), [expected])
  await page.evaluate(() => window.epicsFixture.releaseDependency())
  await picker.getByText('The service is temporarily unavailable. Try again in a moment.', { exact: true }).waitFor()
  assert.equal(await search.inputValue(), 'refund')
  assert.ok(await search.evaluate(input => document.activeElement === input))
  assert.ok(await option.isEnabled())
  assert.equal(await linked.count(), 0)
  await search.press('Enter')
  await picker.waitFor({ state: 'detached' })
  await linked.getByText('Refund flow', { exact: true }).waitFor()
  assert.deepEqual(await writes(), [expected, expected])
  assert.ok(await trigger.evaluate(button => document.activeElement === button))
  await page.close()
}

const retiredChoice = async (context) => {
  for (const replacement of ['new', '']) {
    const page = await open(context, 'retired-choice')
    const shop = page.getByRole('combobox', { name: 'Shop', exact: true })
    assert.equal(await shop.inputValue(), 'old', 'the saved option is still selected after retirement')
    const saved = shop.locator('option:checked')
    assert.equal(await saved.textContent(), 'Old Town')
    assert.equal(await saved.isDisabled(), true)
    assert.equal(await shop.locator('option[value="other"]').count(), 0)
    assert.equal(await page.evaluate(() => window.epicsFixture.calls.some(call => call.method === 'PATCH')), false)
    await shop.selectOption(replacement)
    const edit = await waitForWrite(page, 'PATCH', `/api/v1/tasks/${EPIC}`)
    assert.deepEqual(edit.body.fieldValues, { 'e4000000-0000-4000-8000-000000000002': replacement || null })
    assert.equal(await shop.locator('option[value="old"]').count(), 0, 'the retired choice cannot be added back')
    await page.close()
  }
}

export const runEpicProofs = async ({ browser, routeBytes, settled, shot }) => {
  for (const [width, height] of [[1280, 1000], [390, 844]]) {
    const context = await browser.newContext({ hasTouch: width < 768, viewport: { height, width } })
    await routeBytes(context)
    await epicProofs({ context, settled, shot, width })
    await unconfirmedCreate(context)
    await retryEpicPages(context)
    await childProofs({ context, settled, shot, width })
    await closedEpicProofs(context)
    await reorderProofs(context)
    await dependencyProofs(context)
    await dependencyRefusal(context)
    await retiredChoice(context)
    await context.close()
  }
}
