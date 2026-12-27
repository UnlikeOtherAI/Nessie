import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { queryRuns } from './run-query.mjs'
import { checkNewTableRows, checkPagedInsert } from './run-new-rows.mjs'
import { checkGridDeletion, checkPhoneDeletion } from './run-row-removal.mjs'
import { checkColumnRename } from './run-grid-typing.mjs'
import { checkLiveEdits, checkPhoneEdit } from './run-live-edits.mjs'
import { checkListRecovery } from './run-list-recovery.mjs'
import { TRANSFER_SCREENS, transferJourneys } from './run-transfer.mjs'

/**
 * Pictures of Tables over mock data (./fixture.tsx), in every state of every
 * screen the section tranche built, at 1280 and 390 px: the list's four
 * states and its help rail, New table, Table settings, Recently deleted,
 * the table page's frame, the grid, and the bar's popovers, Ask a question
 * and live changes. Each screen must draw its key words without a page
 * error; then the journeys a person makes through them are clicked through,
 * the import, export, history and card ones in ./run-transfer.mjs.
 * Run with `pnpm --filter @nessie/admin test:e2e:tables`; it is not run in CI.
 * A built preview needs `NESSIE_TABLES_E2E_FIXTURE=1` at build time.
 */
const output = resolve(process.env.TABLES_SHOTS_DIR ?? resolve(homedir(), '.nessie/testing/tables'))
const FIXTURE = `${ADMIN_URL}/e2e/tables/index.html`
const VIEW = '7c000000-0000-4000-8000-000000000001'
const SUMMARY_VIEW = '7c000000-0000-4000-8000-000000000003'
const VENUES = '7b000000-0000-4000-8000-000000000001'
const TOWN_MENU = encodeURIComponent('Options for the column Town')

const SCREENS = [
  { name: 'list-first', query: 'list=first', words: ["Keep your team's lists in tables", 'Import a spreadsheet or CSV',
    'Start an empty table', 'What you can do with one', 'Export to Excel whenever you need it.'],
  absent: ['Recently deleted', 'New table'], absentSelectors: ['[data-page-header-action="tables-import"]',
    '[data-page-header-action="tables-new"]'] },
  { name: 'list-first-deleted', query: 'list=firstDeleted', words: ['Start an empty table', 'Recently deleted'] },
  { name: 'list-returning', query: 'list=returning', words: ['Venues', 'One venue we might sell to', '4,340',
    'Whole team', 'Riverside events', 'Scout ·', 'Recently deleted'],
  wideWords: ['Who can use it', 'Last changed', 'Import', 'New table'] },
  { name: 'list-many', query: 'list=many', words: ['Lighthouses'], placeholder: 'Find a table by name' },
  { name: 'list-creating', query: 'list=creating', words: ['Getting Tables ready for your team…',
    'This takes a few seconds, once.'] },
  { name: 'list-failed', query: 'list=failed', words: ["We couldn't create your table", 'Nothing was lost.', 'Try again'],
    absent: ['Tell whoever runs this Nessie'] },
  { name: 'list-failed-admin', query: 'list=failed&failureCode=1&admin=1', words: ['Tell whoever runs this Nessie',
    'permission'] },
  // A project's Docs › Tables: only that project's tables, its name under the title, and Back to its Docs.
  { name: 'list-project', query: 'list=returning&project=events', words: ['Applicants', 'Riverside events'],
    // The help rail's example names Venues, so the team's other tables are told apart by their own words.
    absent: ['One venue we might sell to', 'Suppliers', 'Stock'], wideWords: ['New table'],
    wideSelectors: ['button[aria-label="Back to Docs"]'] },
  { name: 'list-project-empty', query: 'list=first&project=public', words: ['This project has no tables yet.',
    'Create your first table', 'Import a spreadsheet or CSV'], absent: ["Keep your team's lists in tables"] },
  { name: 'new-table-project', query: 'list=first&project=public&open=Create your first table',
    // The required field's name carries its marker, so it is found by how it starts.
    words: ['Who can see and change it', 'Create table'], chosen: [[/^Project/, 'Public sector']] },
  { name: 'list-help', query: 'list=returning', words: ['What a table is', 'Tables and spreadsheets', 'Who can use a table',
    'Working with an agent', 'Where it is kept',
    'Whatever an agent deletes is kept for 30 days and can be restored, as when a person deletes it.'],
  desktopOnly: true },
  { name: 'new-table', query: 'list=returning&open=New table', words: ['What is one row?', 'Who can see and change it',
    'Everyone in your team, and their agents, can see and change it.', 'Only one project', 'Create table'] },
  { name: 'bin', query: 'page=deleted&bin=some', words: ['Recently deleted', 'Old leads', 'Restore'],
    absent: ['Delete all for good'] },
  { name: 'bin-admin', query: 'page=deleted&bin=some&admin=1', words: ['Old leads', 'Delete all for good'] },
  { name: 'bin-empty', query: 'page=deleted&bin=empty', words: ['No table has been deleted in the last 30 days.'] },
  { name: 'table', query: 'page=table', words: ['Venues', 'One venue we might sell to', 'All rows', 'To research',
    'Filter', 'Sort', '4,340 rows'], wideWords: ['Add row', 'Ask a question', 'Columns', 'Summarise'],
    placeholder: 'Search this table', absent: ['Save as a view'] },
  // A saved view as it was opened offers no Save as a view.
  { name: 'table-view', query: `page=table&view=${VIEW}`, words: ['To research', 'Filter · 1'],
    absent: ['Save as a view'] },
  { name: 'table-plain', query: 'page=table&tableId=plain', words: ['Tasting notes', 'All rows', '0 rows'] },
  { name: 'table-settings', query: 'page=table&open=More', then: 'Table settings', words: ['Table settings',
    'What is one row?', 'For agents', 'Delete table'] },
  { name: 'table-delete', query: 'page=table&open=More', then: 'Delete table', words: ['Venues', 'and its 4,340 rows?',
    'It can be restored for 30 days from Recently deleted.'] },
  { name: 'table-deleted', query: 'page=table&table=deleted', words: ['This table was deleted', 'by Asha Vellacott',
    'then it is deleted for good.', 'Restore table'] },
  { name: 'table-missing', query: 'page=table&table=missing', words: ['404'] },
  { name: 'table-error', query: 'page=table&table=error', words: ["We couldn't open this table",
    "Tables can't be reached just now. Try again in a minute.", 'Try again', 'Back to Tables'] },
  // The grid (UI2): on a phone the same page is the list of rows.
  { name: 'grid', query: 'page=table', words: ['The Copper Kettle', 'Hollowmere'],
    wideWords: ['Name', 'Town', 'Capacity', 'Add a total', 'Add row'],
    wideSelectors: ['[role="columnheader"] svg[data-icon="hash"]'] },
  { name: 'grid-full', query: 'page=table&full=1', words: ['This table has reached 250,000 rows.'] },
  { name: 'grid-error', query: 'page=table&rows=error', words: ["We couldn't load these rows.",
    'That took too long. Try again in a minute.', 'Try again'], absent: ['Narrow the filter.'] },
  { name: 'grid-error-filtered', query: `page=table&rows=error&view=${VIEW}`, words: ["We couldn't load these rows.",
    'That took too long. Narrow the filter.'] },
  { name: 'grid-empty', query: 'page=table&tableId=plain', words: ['No rows yet.',
    'Add the first one, or import a spreadsheet.', 'Import rows'] },
  { name: 'grid-summary', query: `page=table&view=${SUMMARY_VIEW}`, words: ['Showing a summary.', 'Show the rows',
    'Hollowmere', 'Saltwick'] },
  { name: 'grid-column-menu', query: `page=table&open=${TOWN_MENU}`, desktopOnly: true, words: ['Sort A to Z',
    'Sort Z to A', 'Filter by this column', 'Edit column', 'Hide', 'Insert a column left', 'Insert a column right',
    'Remove column'] },
  { name: 'grid-column-add', query: 'page=table&open=Add a column', desktopOnly: true, words: ['Add a column', 'Type',
    'Whole number', 'A count, with no decimals.', 'Date and time', 'What it holds', "Can't be empty", 'No duplicates',
    'Add column'], selectors: ['[role="dialog"] svg[data-icon="hash"]'] },
  { name: 'grid-column-edit', query: `page=table&open=${TOWN_MENU}&then=Edit column`, desktopOnly: true,
    words: ['Edit column', 'For agents', 'Save'] },
  { name: 'grid-column-remove', query: `page=table&open=${TOWN_MENU}&then=Remove column`, desktopOnly: true,
    words: ['Its values are kept for 30 days and can be restored from History.', 'Keep'] },
  { name: 'row-page', query: 'page=row', words: ['The Copper Kettle', 'Town', 'Capacity', 'Researched'] },
  // Queries (UI3a): the bar's popovers, the question panel, live changes.
  { name: 'query-filter', query: 'page=table&open=Filter', words: ['Show rows that match', 'of these',
    'No conditions yet: every row shows.', 'Add a condition', 'Add a group'] },
  { name: 'query-filter-view', query: `page=table&view=${VIEW}&open=Filter · 1`, words: ['Show rows that match'],
    chosen: [['Column', 'Researched'], ['How it compares', 'is no']] },
  { name: 'query-sort', query: 'page=table&open=Sort', words: ['Not sorted', 'Add a sort'] },
  { name: 'query-columns', query: 'page=table&open=Columns', desktopOnly: true, words: ['Show all', 'Capacity'] },
  { name: 'query-summarise', query: 'page=table&open=Summarise', desktopOnly: true, words: ['Group rows by',
    'Show for each group', 'Add a column to group by'], chosen: [['What to show', 'Number of rows']] },
  { name: 'query-ask', query: 'page=table&open=Ask a question', words: ['Ask in your own words', 'Build it by hand'],
    placeholder: 'How many food venues in York have an email?' },
  { name: 'query-live', query: 'page=table&live=agent', words: ['Scout is updating this table', 'See what changed'] },
  // Import, export, history and the conversation card (UI3b): ./run-transfer.mjs.
  ...TRANSFER_SCREENS,
]

const cell = (page, row, col) => page.locator(`[role="gridcell"][data-row="${row}"][data-col="${col}"]`)
const lastWrite = (page) => page.evaluate((id) => window.tablesFixture.writes(id).at(-1), VENUES)

/** Edit a cell as a person does: double-click, type, Enter. */
const editCell = async (page, row, col, text) => {
  await cell(page, row, col).dblclick()
  const editor = page.getByTestId('cell-editor').locator('input, textarea, select').first()
  await editor.fill(text)
  await editor.press('Enter')
}

/** The grid, clicked through at 1280 px against the fixture's mock. */
const gridJourneys = async (page) => {
  // One edit round trip: one update carrying the row's version, and the cell shows the saved value.
  await page.goto(`${FIXTURE}?page=table`)
  await editCell(page, 0, 1, 'Saltwick')
  await cell(page, 0, 1).getByText('Saltwick').waitFor()
  assert.deepEqual(await lastWrite(page), { table: 'venues', mode: 'update',
    rows: [{ id: 'r-1', values: { town: 'Saltwick' }, ifVersion: 1 }] })
  // Enter moved the cursor down; arrows move it; typing starts an edit with that key.
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('E')
  await page.getByTestId('cell-editor').waitFor()
  await cell(page, 1, 2).getByTestId('cell-editor').getByRole('listbox', { name: 'Category', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  // A value that does not fit keeps the editor open with the reason under it.
  await cell(page, 0, 4).dblclick()
  const input = page.getByTestId('cell-editor').locator('input')
  const fieldHeight = await input.evaluate((field) => field.clientHeight)
  assert.ok(fieldHeight > 0)
  await input.fill('lots')
  await input.press('Enter')
  const reason = page.getByTestId('cell-editor').getByRole('alert')
  await reason.waitFor()
  assert.equal(await reason.innerText(), "That isn't a whole number.")
  assert.equal(await input.inputValue(), 'lots')
  assert.equal(await input.evaluate((field) => field.clientHeight), fieldHeight)
  await input.click()
  await input.fill('still not a number')
  await input.press('Enter')
  assert.equal(await input.inputValue(), 'still not a number')
  assert.equal(await input.evaluate((field) => field.clientHeight), fieldHeight)
  await input.fill('47')
  await cell(page, 1, 1).click()
  await page.getByTestId('cell-editor').waitFor({ state: 'detached' })
  await cell(page, 0, 4).getByText('47').waitFor()
  // Moving the caret or confirming an IME candidate must not end the edit.
  await cell(page, 0, 1).dblclick()
  await input.fill('Southport')
  await input.click()
  assert.equal(await input.inputValue(), 'Southport')
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await input.press('Escape')
  await cell(page, 0, 1).getByText('Saltwick').waitFor()
  // The first press inside a list of choices selects the option. The second commits it once.
  await cell(page, 0, 2).dblclick()
  await page.getByTestId('cell-editor').getByRole('option', { name: 'Drink' }).dblclick()
  await page.getByTestId('cell-editor').waitFor({ state: 'detached' })
  await cell(page, 0, 2).getByText('Drink').waitFor()
  await page.waitForFunction((id) => window.tablesFixture.writes(id).length >= 3, VENUES)
  assert.deepEqual(await page.evaluate((id) => window.tablesFixture.writes(id).map((write) => write.rows[0].values),
    VENUES), [{ town: 'Saltwick' }, { capacity: 47 }, { category: 'drink' }])
  await page.goto(`${FIXTURE}?page=table&write=duplicate`)
  await editCell(page, 0, 0, 'Ropewalk Hall')
  await see(page, 'Another row already has this value.')
  // Someone else changed the row first: the cell shows theirs, and the toast offers this person's back.
  await page.goto(`${FIXTURE}?page=table&write=conflict`)
  await editCell(page, 0, 0, 'The Copper Pot')
  await see(page, 'Someone changed this row a moment ago. It now shows the latest.')
  await page.getByRole('button', { name: 'Use mine' }).waitFor()
  // A slow server: a saved value and a ticked box are on screen before it answers, the editor has closed, and
  // the second save of the row names the version the first one answered with, so it is not refused.
  await page.goto(`${FIXTURE}?page=table&latency=1500`)
  await cell(page, 2, 0).waitFor({ timeout: 60_000 })
  const sent = await page.evaluate((id) => window.tablesFixture.writes(id).length, VENUES)
  await editCell(page, 2, 1, 'Lowmoor Quay')
  await cell(page, 2, 1).getByText('Lowmoor Quay').waitFor({ timeout: 1_000 })
  await page.getByTestId('cell-editor').waitFor({ state: 'detached', timeout: 1_000 })
  // A click on the centred checkbox already toggles it. Space would undo the click.
  const researched = cell(page, 2, 5).getByRole('checkbox')
  assert.equal(await researched.isChecked(), false)
  await researched.click()
  await cell(page, 2, 5).getByRole('checkbox', { checked: true }).waitFor({ timeout: 1_000 })
  assert.equal(await researched.getAttribute('title'), 'Yes')
  await page.waitForFunction(([id, count]) => window.tablesFixture.writes(id).length >= count, [VENUES, sent + 2],
    { timeout: 15_000 })
  const [town, ticked] = await page.evaluate((id) => window.tablesFixture.writes(id).slice(-2), VENUES)
  assert.deepEqual(town.rows[0].values, { town: 'Lowmoor Quay' })
  assert.deepEqual(ticked.rows[0], { id: town.rows[0].id, values: { researched: true },
    ifVersion: town.rows[0].ifVersion + 1 })
  assert.equal(await page.getByText('changed this row a moment ago', { exact: false }).count(), 0)
  // A Yes/No box sits in the middle of its cell, across and down.
  const offset = await cell(page, 2, 5).evaluate((element) => {
    const box = element.querySelector('[data-testid="yes-no-box"]').getBoundingClientRect()
    const frame = element.getBoundingClientRect()
    return [Math.abs(box.left + box.right - frame.left - frame.right) / 2,
      Math.abs(box.top + box.bottom - frame.top - frame.bottom) / 2]
  })
  assert.ok(offset.every((distance) => distance <= 1.5), `the box is off centre by ${offset.join(' × ')} px`)
  // Add row puts the cursor in the new row's first cell, and its Yes/No cell, never set, still shows its box.
  await page.goto(`${FIXTURE}?page=table`)
  await page.getByRole('button', { name: 'Add row' }).first().click()
  await page.getByTestId('cell-editor').waitFor()
  assert.equal((await lastWrite(page)).mode, 'insert')
  const added = await page.getByTestId('cell-editor').evaluate((editor) =>
    editor.closest('[role="row"]')?.querySelector('[role="gridcell"]')?.getAttribute('data-row'))
  await cell(page, Number(added), 5).locator('[data-testid="yes-no-box"]').waitFor({ timeout: 5_000 })
  await checkPagedInsert(page, FIXTURE, VENUES)
  // The footer's total is the server's, over the rows showing.
  await page.goto(`${FIXTURE}?page=table`)
  await page.getByTestId('footer-capacity').click()
  await page.getByRole('menuitemradio', { name: 'Total' }).click()
  await see(page, 'Of the 4,340 rows showing:')
  // Ticked rows: the bar, the delete and its Undo; every row asks first.
  await cell(page, 1, 0).hover()
  await page.getByLabel('Select row 2', { exact: true }).check()
  await see(page, '1 row selected')
  await page.getByRole('button', { name: 'Delete 1 row' }).click()
  await see(page, '1 row deleted.')
  await page.getByRole('button', { name: 'Undo' }).waitFor()
  await page.getByLabel('Select every row showing').check()
  await page.getByRole('button', { name: /^Delete 4,339 rows$/ }).click()
  await see(page, 'Delete 4,339 rows?')
  await see(page, 'They are kept for 30 days and can be restored from History.')
  await checkGridDeletion(page, FIXTURE, VENUES)
  await checkColumnRename(page, FIXTURE, VENUES)
  await checkLiveEdits(page, FIXTURE, VENUES)
  // A type change that would empty values says how many, names the cost, and shows those rows.
  await page.goto(`${FIXTURE}?page=table&column=convert&open=${TOWN_MENU}&then=Edit column`)
  await page.getByText('Whole number', { exact: true }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await see(page, "38 values aren't whole numbers and will be emptied.")
  await page.getByRole('button', { name: 'Change and empty 38 values' }).waitFor()
  await page.getByRole('button', { name: 'Show these rows' }).click()
  await see(page, 'Filter · 1')
  // No duplicates while values repeat is refused in place.
  await page.goto(`${FIXTURE}?page=table&column=repeats&open=${TOWN_MENU}&then=Edit column`)
  await page.getByRole('switch', { name: 'No duplicates' }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await see(page, '12 values appear more than once.')
}


/** The phone's list of rows and a row's own page, at 390 px. */
const phoneJourneys = async (browser) => {
  const context = await browser.newContext({ hasTouch: true, locale: 'en-GB', viewport: { height: 844, width: 390 } })
  const page = await context.newPage()
  await page.goto(`${FIXTURE}?page=table`)
  await page.getByRole('button', { name: /The Copper Kettle/ }).first().click()
  await page.locator(`main[data-fixture-path="/knowledge-base/tables/${VENUES}/rows/r-1"]`).waitFor()
  const town = page.getByTestId('row-field-town').locator('input')
  await town.fill('Brackenford')
  await town.blur()
  await see(page, 'Saved')
  assert.deepEqual(await lastWrite(page), { table: 'venues', mode: 'update',
    rows: [{ id: 'r-1', values: { town: 'Brackenford' }, ifVersion: 1 }] })
  const capacity = page.getByTestId('row-field-capacity').locator('input')
  await capacity.fill('lots')
  await capacity.blur()
  await see(page, "That isn't a whole number.")
  assert.equal(await capacity.inputValue(), 'lots')
  await capacity.fill('47')
  await capacity.blur()
  await page.getByTestId('row-field-capacity').getByText('Saved').waitFor()
  assert.equal(await capacity.inputValue(), '47')
  assert.equal(await capacity.getAttribute('aria-invalid'), null)
  assert.deepEqual((await lastWrite(page)).rows[0].values, { capacity: 47 })

  await page.goto(`${FIXTURE}?page=row&write=duplicate`)
  await town.fill('Southport')
  await town.blur()
  await see(page, 'Another row already has this value.')
  assert.equal(await town.inputValue(), 'Southport')
  await town.fill('Hollowmere')
  await town.blur()
  assert.equal(await town.getAttribute('aria-invalid'), null)

  await page.goto(`${FIXTURE}?page=row&latency=1200`)
  await town.fill('Southport')
  await town.blur()
  assert.equal(await town.inputValue(), 'Southport')
  await town.fill('Lowmoor')
  await page.waitForFunction((id) => window.tablesFixture.writes(id).length === 1, VENUES)
  assert.equal(await town.inputValue(), 'Lowmoor')
  await town.blur()
  await page.getByTestId('row-field-town').getByText('Saved').waitFor()
  assert.deepEqual((await lastWrite(page)).rows[0].values, { town: 'Lowmoor' })
  await checkPhoneDeletion(page, FIXTURE, VENUES)
  await checkPhoneEdit(page, FIXTURE, VENUES)
  await context.close()
}

/** One screen in one state: its key words, its fields and choices, nothing it must not show, and its picture. */
const checkScreen = async (page, screen, width) => {
  await page.goto(`${FIXTURE}?${screen.query}`, { timeout: 90_000 })
  if (screen.then) {
    await page.getByRole('menuitem', { name: screen.then }).click({ timeout: 60_000 })
  }
  for (const words of [...screen.words, ...width === 1280 ? screen.wideWords ?? [] : []]) await see(page, words)
  if (screen.placeholder) {
    // A phone draws some fields in a sheet, outside `main`.
    await page.locator(`:is(input, textarea)[placeholder="${screen.placeholder}"]:visible`).first().waitFor()
  }
  // A field's value and a menu's choice are not text on the page.
  for (const [label, value] of screen.fields ?? []) {
    assert.equal(await page.getByLabel(label, { exact: true }).locator('visible=true').first().inputValue(), value,
      `${screen.name}: ${label}`)
  }
  for (const [label, option] of screen.chosen ?? []) {
    const menu = page.getByLabel(label, { exact: true }).locator('visible=true').first()
    assert.equal(await menu.evaluate((select) => select.selectedOptions[0]?.textContent), option,
      `${screen.name}: ${label}`)
  }
  for (const selector of [...screen.selectors ?? [], ...width === 1280 ? screen.wideSelectors ?? [] : []]) {
    await page.locator(selector).first().waitFor({ timeout: 30_000 })
  }
  for (const selector of screen.absentSelectors ?? []) {
    assert.equal(await page.locator(selector).count(), 0, `${screen.name}: ${selector}`)
  }
  for (const words of screen.absent ?? []) {
    assert.equal(await page.getByText(words, { exact: false }).count(), 0, `${screen.name}: ${words}`)
  }
  // The arrival motion holds the body back for a moment; wait it out before the picture.
  await page.waitForTimeout(300)
  await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `${screen.name}-${width}.png`) })
}

/** New table, its refusals, Table settings, views in the address, emptying the bin and restoring a table. */
const listJourneys = async (page) => {
  const create = async (query) => {
    await page.goto(`${FIXTURE}?${query}`)
    await page.getByRole('button', { name: 'Start an empty table' }).click()
    await page.getByLabel('Name').fill('Harbour stalls')
    await page.getByLabel('What is one row?').fill('One stall on the quay')
    await page.getByRole('button', { name: 'Create table' }).click()
  }
  // The first table opens on its own page with the three starter columns asked for.
  await create('list=first&create=ok')
  await page.locator('main[data-fixture-path="/knowledge-base/tables/7b000000-0000-4000-8000-000000000007"]').waitFor()
  await see(page, 'Harbour stalls')
  await checkNewTableRows(page)
  // While the database is being made the list waits in words and tries again by itself.
  await create('list=first&create=preparing')
  await see(page, 'Getting Tables ready for your team…')
  await page.locator('main[data-fixture-path="/knowledge-base/tables/7b000000-0000-4000-8000-000000000007"]').waitFor({ timeout: 30_000 })
  assert.equal(await page.evaluate(() => window.tablesFixture.creates()), 3)
  // A database that cannot be reached is the failure screen, never a server sentence.
  await create('list=first&create=unavailable')
  await see(page, "We couldn't create your table")
  assert.equal(await page.getByText('Refused by the Tables fixture').count(), 0)
  // A refusal the person can act on stays in the dialog, in the interface's own words.
  await create('list=first&create=refused')
  await see(page, 'Your team has as many tables as it can hold.')
  // A project's table is offered only with a project chosen.
  await page.goto(`${FIXTURE}?list=returning&open=New table`)
  // ChoiceGroup lays a real radio over the whole card, including its label.
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Only one project', { exact: true }).waitFor()
  const onlyProject = dialog.getByRole('radio', {
    exact: true, name: 'Only one project Only people in that project, and their agents.',
  })
  await onlyProject.check()
  // The field's name carries the required mark after it.
  const project = dialog.getByRole('combobox', { name: /^Project\b/ })
  await project.waitFor()
  assert.equal(await project.inputValue(), '')
  await dialog.getByLabel('Name').fill('Quayside')
  await dialog.getByRole('button', { name: 'Create table' }).click()
  await dialog.getByText('Required', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.tablesFixture.creates()), 0)
  // Opening the same picker in settings must not silently save the first project.
  await page.goto(`${FIXTURE}?page=table&open=More`)
  await page.getByRole('menuitem', { name: 'Table settings' }).click()
  await onlyProject.check()
  await project.getByRole('option', { name: 'Riverside events' }).waitFor({ state: 'attached' })
  assert.equal(await project.inputValue(), '')
  assert.deepEqual(await page.evaluate(() => window.tablesFixture.updates()), [])
  await project.selectOption({ label: 'Riverside events' })
  await page.waitForFunction(() => window.tablesFixture.updates().length > 0)
  assert.deepEqual(await page.evaluate(() => window.tablesFixture.updates()), [
    { projectId: '7a000000-0000-4000-8000-0000000000e1' },
  ])
  // Widening a project's table to the whole team is said first.
  await page.goto(`${FIXTURE}?page=table&tableId=plain&open=More`)
  await page.getByRole('menuitem', { name: 'Table settings' }).click()
  await dialog.getByText('Whole team', { exact: true }).waitFor()
  await dialog.getByRole('radio', {
    exact: true, name: 'Whole team Everyone in your team, and their agents, can see and change it.',
  }).click()
  await see(page, 'Everyone in Harbour Lane Sales will be able to see and change this table.')
  // A view is kept in the address, and All rows clears it.
  await page.goto(`${FIXTURE}?page=table`)
  await page.getByRole('tab', { name: 'To research' }).click()
  await page.locator('main[data-fixture-search*="view="]').waitFor()
  await see(page, 'Filter · 1')
  await page.getByRole('tab', { name: 'All rows' }).click()
  await page.getByRole('button', { name: 'Filter', exact: true }).waitFor()
  // Delete all for good asks twice.
  await page.goto(`${FIXTURE}?page=deleted&bin=some&admin=1`)
  await page.getByRole('button', { name: 'Delete all for good' }).click()
  await see(page, 'Delete 1 table for good?')
  await page.getByRole('button', { name: 'Continue' }).click()
  await see(page, "This can't be undone.")
  await page.getByRole('button', { name: 'Delete for good' }).click()
  await see(page, 'No table has been deleted in the last 30 days.')
  // A deleted table is restored where it is read.
  await page.goto(`${FIXTURE}?page=table&table=deleted`)
  await page.getByRole('button', { name: 'Restore table' }).click()
  await page.getByTestId('table-screen').waitFor()
}

const admin = await startAdmin({ reuseExisting: true })
const browser = await launchBrowser()
// TABLES_THEME=midnight takes every picture in that theme: each context the journeys open draws it.
const THEME = process.env.TABLES_THEME
if (THEME) {
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (options) => {
    const context = await newContext(options)
    await context.addInitScript((theme) => { window.__tablesFixtureTheme = theme }, THEME)
    return context
  }
}
// Dialogs, sheets and toasts are drawn in a portal outside `main`, so the whole page is read.
const see = (page, text) => page.locator('body').getByText(text, { exact: false }).locator('visible=true').first()
  .waitFor({ timeout: 60_000 })
/** Every failure in one run: the screen or journey, its first line, and a picture of where it stood. */
const failures = []
const attempt = async (name, page, run) => {
  try {
    await run()
  } catch (error) {
    // The first line, and what it was waiting for, which is where a timeout says what it missed.
    const lines = String(error?.message ?? error).split('\n')
    const waiting = lines.find((line) => line.includes('waiting for'))?.trim() ?? ''
    const sites = [...String(error?.stack ?? '').matchAll(/\brun[\w-]*\.mjs:\d+:\d+/g)].map(([site]) => site)
    failures.push(`${name} [${sites.join(' ← ')}]: ${lines[0]} ${waiting}`)
    await page?.screenshot({ fullPage: true, path: resolve(output, `${name}-failed.png`) }).catch(() => undefined)
  }
}

try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    for (const screen of SCREENS) {
      if (screen.desktopOnly && width === 390) continue
      await attempt(`${screen.name}-${width}`, page, () => checkScreen(page, screen, width))
    }
    await attempt(`list-recovery-${width}`, page, () => checkListRecovery(page, FIXTURE))
    if (errors.length > 0) failures.push(`page errors at ${width}px: ${errors.join(' | ')}`)
    await context.close()
  }

  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  const page = await context.newPage()
  await attempt('journey-list', page, () => listJourneys(page))
  await attempt('journey-grid', page, () => gridJourneys(page))
  await queryRuns(browser, page, { attempt, fixturePage: FIXTURE, output, see })
  await context.close()
  await attempt('journey-phone', null, () => phoneJourneys(browser))
  await transferJourneys(browser, { attempt, fixturePage: FIXTURE, output })
  console.log(`Tables pictures taken: ${output}`)
  if (failures.length > 0) {
    console.error(`${failures.length} failed:\n${failures.join('\n')}`)
    process.exitCode = 1
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
