import assert from 'node:assert/strict'

/**
 * Ticket types in the ticket-dialog suite (docs/standards/ticket-types-and-
 * epics.md), at 1280 and 390 px:
 *
 * - `types`: Board → Settings → Types — the board's four types in order with
 *   their counts; a new type made with its own mark and colour, a taken name
 *   refused on the form; a rename in place; a move up; a recolour; a delete
 *   whose replacement must be chosen before Delete wakes, and one with no
 *   tickets that needs no choice. Shots 40–41. With `&epics=1`: an epic
 *   type's *Holds tickets* mark, the remedy Delete names while no other epic
 *   type exists, a new type made an epic on the form, and then only epic types
 *   offered to replace it. Shots 50–51.
 * - `type-field`: the dialog's Type field on a Bug — the board's types with
 *   their marks and never the other board's, *Manage types…* to this board's
 *   tab, a change posted as it is picked; the Create menu's ticket offering the
 *   chosen board's types, starting the type over when the board changes and
 *   posting it with the create; and that ticket waiting for a board when its
 *   board is not known. Shots 42–44.
 */

const PROJECT = '10000000-0000-4000-8000-000000000002'
const BOARD = '10000000-0000-4000-8000-000000000003'
const OTHER_BOARD = '10000000-0000-4000-8000-000000000008'
const TYPE = {
  bug: 'a0000000-0000-4000-8000-000000000001',
  otherBoardBug: 'a0000000-0000-4000-8000-000000000009',
  feature: 'a0000000-0000-4000-8000-000000000002',
  epic: 'a0000000-0000-4000-8000-000000000003',
}

const rowNames = (page) =>
  page.locator('ul[aria-label="Types"] > li').evaluateAll((rows) =>
    rows.map((row) => row.querySelector('.admin-type-mark')?.getAttribute('aria-label')))

const typeRow = (page, name) => page.locator('ul[aria-label="Types"] > li').filter({
  has: page.locator(`.admin-type-mark[aria-label="${name}"]`),
})

const lastCall = async (calls, page, method, suffix) =>
  (await calls(page)).filter((call) => call.method === method && call.path.endsWith(suffix)).at(-1)

/** Wait for the fixture to record a write, and say what it did record when none came. */
const waitForCall = async (calls, page, method, path) => {
  for (let tries = 0; tries < 50; tries += 1) {
    const found = (await calls(page)).filter((call) => call.method === method && call.path === path).at(-1)
    if (found) return found
    await page.waitForTimeout(100)
  }
  const writes = (await calls(page)).filter((call) => call.method !== 'GET')
  throw new Error(`no ${method} ${path}; the fixture saw ${JSON.stringify(writes)}`)
}

export const runTypeProofs = async ({ browser, calls, open, routeBytes, settled, shot }) => {
  for (const [width, height] of [[1280, 1000], [390, 844]]) {
    const context = await browser.newContext({
      hasTouch: width < 768,
      viewport: { height, width },
    })
    await routeBytes(context)

    // 40, 41 — Board → Settings → Types.
    {
      const page = await open(context, 'scenario=types')
      await page.locator('ul[aria-label="Types"] > li').nth(3).waitFor()
      assert.deepEqual(await rowNames(page), ['Bug', 'Feature', 'Epic', 'Chore'])
      await typeRow(page, 'Bug').getByText('12 tickets').waitFor()
      await typeRow(page, 'Epic').getByText('No tickets').waitFor()
      await settled(page)
      await page.screenshot({ fullPage: true, path: shot(`40-types-settings-${width}.png`) })

      // New type: its own name, mark and colour; a taken name is refused on the form.
      await page.getByRole('button', { name: 'New type' }).click()
      const form = page.getByTestId('new-type-form')
      await form.getByRole('textbox', { name: 'New type name' }).fill('bug')
      await form.getByRole('button', { name: 'Add' }).click()
      await form.getByRole('alert').filter({ hasText: 'A type with this name exists.' }).waitFor()
      await form.getByRole('textbox', { name: 'New type name' }).fill('Spike')
      await form.locator('[data-type-icon-picker]').click()
      await page.getByRole('button', { name: 'Research', exact: true }).click()
      await form.getByRole('button', { name: 'Add' }).click()
      await typeRow(page, 'Spike').waitFor()
      const created = await lastCall(calls, page, 'POST', `/boards/${BOARD}/types`)
      assert.equal(created?.body?.name, 'Spike')
      assert.equal(created?.body?.icon, 'research')
      assert.match(String(created?.body?.color), /^#[0-9a-f]{6}$/)
      assert.equal(created?.body?.role, 'standard', 'a new type is a standard ticket unless the form says otherwise')
      assert.equal(await typeRow(page, 'Spike').locator('.admin-type-mark').getAttribute('data-type-icon'), 'research')

      // Rename in place: Enter saves.
      await typeRow(page, 'Chore').getByRole('button', { name: 'Chore', exact: true }).click()
      const name = page.getByRole('textbox', { name: 'Name of Chore' })
      await name.fill('Maintenance')
      await name.press('Enter')
      await typeRow(page, 'Maintenance').waitFor()
      assert.deepEqual((await lastCall(calls, page, 'PATCH', `/types/a0000000-0000-4000-8000-000000000004`))?.body, { name: 'Maintenance' })

      // The shared handle supports keyboard ordering as well as touch.
      const handle = page.getByRole('button', { name: 'Reorder Epic', exact: true })
      await handle.focus()
      await page.keyboard.press('Space')
      await page.getByRole('button', { name: 'Reorder Epic', exact: true, pressed: true }).waitFor()
      await settled(page)
      await page.keyboard.press('ArrowUp')
      await settled(page)
      await page.keyboard.press('Space')
      const moved = await waitForCall(calls, page, 'PATCH', `/api/v1/tasks/projects/${PROJECT}/boards/${BOARD}/types/${TYPE.epic}`)
      assert.deepEqual(moved.body, { position: 1 })
      await page.waitForFunction(() =>
        document.querySelectorAll('ul[aria-label="Types"] > li')[1]?.querySelector('.admin-type-mark')?.getAttribute('aria-label') === 'Epic')
      assert.deepEqual(await rowNames(page), ['Bug', 'Epic', 'Feature', 'Maintenance', 'Spike'])

      // Recolour through the shared swatch picker.
      await typeRow(page, 'Feature').locator('.admin-label-swatch-button').first().click()
      await page.getByRole('button', { name: 'Blue', exact: true }).click()
      assert.deepEqual((await lastCall(calls, page, 'PATCH', `/types/${TYPE.feature}`))?.body, { color: '#3b82f6' })

      // Delete Bug: its twelve tickets go where the person says, and Delete
      // waits for the choice — "No type" is a decision, never a default.
      await page.getByRole('button', { name: 'Delete Bug' }).click()
      const dialog = page.getByRole('dialog', { name: 'Delete “Bug”' })
      await dialog.getByText('12 tickets have the type “Bug”.').waitFor()
      const confirm = dialog.getByTestId('delete-type-confirm')
      assert.equal(await confirm.isDisabled(), true, 'nothing chosen, nothing deleted')
      const options = await dialog.locator('select option:not([disabled])').allInnerTexts()
      assert.deepEqual(options, ['No type', 'Epic', 'Feature', 'Maintenance', 'Spike'], 'every other type of this board')
      await dialog.locator('select').selectOption({ label: 'Feature' })
      await settled(page)
      await page.screenshot({ path: shot(`41-types-delete-${width}.png`) })
      await confirm.click()
      await dialog.waitFor({ state: 'detached' })
      assert.deepEqual((await lastCall(calls, page, 'POST', `/types/${TYPE.bug}/delete`))?.body, { replacementTypeId: TYPE.feature })
      await typeRow(page, 'Feature').getByText('17 tickets').waitFor()
      assert.equal(await typeRow(page, 'Bug').count(), 0)

      // A type no ticket carries needs no choice.
      await page.getByRole('button', { name: 'Delete Epic' }).click()
      const empty = page.getByRole('dialog', { name: 'Delete “Epic”' })
      await empty.getByText('No ticket has this type.').waitFor()
      await empty.getByTestId('delete-type-confirm').click()
      await empty.waitFor({ state: 'detached' })
      assert.deepEqual((await lastCall(calls, page, 'POST', `/types/${TYPE.epic}/delete`))?.body, { replacementTypeId: null })
      await page.close()
    }

    // 50, 51 — what a type is, chosen once when it is made: an epic type's
    // mark, and deleting an epic type whose epics hold tickets.
    {
      const page = await open(context, 'scenario=types&epics=1')
      await typeRow(page, 'Epic').locator('[data-type-holds-tickets]').waitFor()
      assert.equal(await typeRow(page, 'Bug').locator('[data-type-holds-tickets]').count(), 0, 'only an epic type')
      // No other epic type yet: Delete names the remedy and waits.
      await page.getByRole('button', { name: 'Delete Epic' }).click()
      const stuck = page.getByRole('dialog', { name: 'Delete “Epic”' })
      await stuck.getByTestId('delete-type-epics-hold')
        .getByText('2 of these epics hold tickets. Remove their tickets first, or add another epic type.').waitFor()
      assert.equal(await stuck.getByTestId('delete-type-confirm').isDisabled(), true)
      assert.deepEqual(await stuck.locator('select option:not([disabled])').allInnerTexts(), [], 'nothing can replace it')
      await stuck.getByRole('button', { name: 'Cancel' }).click()
      await stuck.waitFor({ state: 'detached' })

      // A new type says what it is, once.
      await page.getByRole('button', { name: 'New type' }).click()
      const form = page.getByTestId('new-type-form')
      await form.getByRole('textbox', { name: 'New type name' }).fill('Initiative')
      await form.getByRole('radio', { name: 'Epic — can hold other tickets' }).check()
      await settled(page)
      await page.screenshot({ path: shot(`50-types-epic-role-${width}.png`) })
      await form.getByRole('button', { name: 'Add' }).click()
      await typeRow(page, 'Initiative').locator('[data-type-holds-tickets]').waitFor()
      assert.equal((await lastCall(calls, page, 'POST', `/boards/${BOARD}/types`))?.body?.role, 'epic')
      const initiative = await typeRow(page, 'Initiative').locator('[data-type-id]').getAttribute('data-type-id')
      assert.ok(initiative)

      // Now only an epic type may take Epic's place, and "No type" is no choice.
      await page.getByRole('button', { name: 'Delete Epic' }).click()
      const dialog = page.getByRole('dialog', { name: 'Delete “Epic”' })
      await dialog.getByText('2 of these epics hold tickets, so they can only become another kind of epic.').waitFor()
      assert.deepEqual(await dialog.locator('select option:not([disabled])').allInnerTexts(), ['Initiative'])
      await dialog.locator('select').selectOption({ label: 'Initiative' })
      await settled(page)
      await page.screenshot({ path: shot(`51-types-delete-epic-${width}.png`) })
      await dialog.getByTestId('delete-type-confirm').click()
      await dialog.waitFor({ state: 'detached' })
      assert.deepEqual((await lastCall(calls, page, 'POST', `/types/${TYPE.epic}/delete`))?.body, { replacementTypeId: initiative })
      await page.close()
    }

    // 42, 43 — the dialog's Type field on a Bug.
    {
      const page = await open(context, 'scenario=type-field')
      const dialog = page.getByRole('dialog', { name: 'Task details' })
      await dialog.waitFor()
      const field = dialog.locator('[data-task-type-field]')
      const trigger = field.getByRole('button', { name: 'Type' })
      await trigger.locator('.admin-type-mark[aria-label="Bug"]').waitFor()
      const beforePriority = await field.evaluate((node) => {
        const priority = node.closest('.task-dialog-meta').querySelector('[aria-label="Priority"]')
        return priority && Boolean(node.compareDocumentPosition(priority) & Node.DOCUMENT_POSITION_FOLLOWING)
      })
      assert.ok(beforePriority, 'the Type field appears before Priority in the meta column')
      await settled(page)
      await page.screenshot({ path: shot(`42-type-field-${width}.png`) })

      await trigger.click()
      const listbox = page.getByRole('listbox', { name: 'Type' })
      await listbox.waitFor()
      assert.deepEqual(await listbox.getByRole('option').allInnerTexts(), ['No type', 'Bug', 'Feature', 'Epic', 'Chore'],
        'this board\'s types and no other board\'s')
      assert.equal(await listbox.getByRole('option', { name: 'Bug' }).getAttribute('aria-selected'), 'true')
      const manage = page.getByRole('link', { name: 'Manage types…' })
      assert.equal(await manage.getAttribute('href'), `/projects/${PROJECT}/boards/${BOARD}/settings?tab=types`)
      await settled(page)
      await page.screenshot({ path: shot(`43-type-field-open-${width}.png`) })

      // Keyboard: arrows move, Enter picks.
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await trigger.locator('.admin-type-mark[aria-label="Feature"]').waitFor()
      const saved = await waitForCall(calls, page, 'PATCH', '/api/v1/tasks/10000000-0000-4000-8000-000000000006')
      assert.equal(saved.body?.typeId, TYPE.feature, 'the Type field saves when it is picked')
      await page.close()
    }

    // The Create menu's ticket reads the chosen board's types; a new board
    // starts the type over (the old board's would be refused there), and the
    // create posts the type with the board it lands on. (The signed-in
    // scenario: the suite's creates are proved there.)
    {
      const page = await open(context, 'scenario=ticket')
      const dialog = page.getByRole('dialog', { name: 'New task' })
      const boardField = dialog.getByRole('combobox', { name: 'Board' })
      await boardField.waitFor()
      const trigger = dialog.locator('[data-task-type-field]').getByRole('button', { name: 'Type' })
      await trigger.click()
      await page.getByRole('listbox', { name: 'Type' }).getByRole('option', { name: 'Bug' }).click()
      await trigger.locator('.admin-type-mark[aria-label="Bug"]').waitFor()
      await boardField.selectOption(OTHER_BOARD)
      await trigger.getByText('No type').waitFor()
      await trigger.click()
      const listbox = page.getByRole('listbox', { name: 'Type' })
      assert.deepEqual(await listbox.getByRole('option').allInnerTexts(), ['No type', 'Bug'], 'the chosen board’s types')
      await listbox.getByRole('option', { name: 'Bug' }).click()
      await dialog.getByRole('textbox', { name: 'Title' }).fill('Checkout drops the coupon')
      await dialog.getByRole('button', { name: 'Create task' }).click()
      const created = await waitForCall(calls, page, 'POST', '/api/v1/tasks')
      assert.equal(created.body?.boardId, OTHER_BOARD)
      assert.equal(created.body?.typeId, TYPE.otherBoardBug, 'the type of the board it lands on')
      await page.close()
    }

    // 44 — the Create menu's ticket, its board not known: the type waits for one.
    {
      // Encoded: a literal `/api/` in the page's own URL would match the byte route.
      const page = await open(context, `scenario=ticket&fail=${encodeURIComponent(`/api/v1/tasks/projects/${PROJECT}/boards`)}`)
      const dialog = page.getByRole('dialog', { name: 'New task' })
      const field = dialog.locator('[data-task-type-field]')
      await field.getByText('Choose a board first').waitFor()
      assert.equal(await field.getByRole('button', { name: 'Type' }).isDisabled(), true)
      await settled(page)
      await page.screenshot({ path: shot(`44-type-field-choose-board-${width}.png`) })
      await page.close()
    }
    await context.close()
  }
}
