import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

/**
 * The import, export, history and card half of the Tables pictures and
 * journeys (UI3b), over ./mock-transfer.ts: screens at 1280 and 390 px, then
 * an import from upload to Open table with skipped rows and the refusals, an
 * export, the History drawer with a restore, the card in its forms, and the
 * section absent when Tables are off.
 */
const VENUES = '7b000000-0000-4000-8000-000000000001'
const CREATED = '7b000000-0000-4000-8000-000000000007'
const VIEW = '7c000000-0000-4000-8000-000000000001'
/** The fixture page, set by `transferJourneys`. */
let fixture = ''

export const TRANSFER_SCREENS = [
  { name: 'import-source', query: 'page=import', words: ['Where is the list?', 'Upload a file',
    'Drop a CSV or Excel file here, or choose one', 'Choose from Documents', 'Documents space'],
  absent: ['file space'] },
  { name: 'import-columns', query: 'page=import&upload=1', words: ['Check the columns', 'We read', '4,340 rows',
    'Venues master.csv', '6 of 6 columns', 'will be imported.', 'Include all', 'Include none',
    "Only 6 different values, so you'll pick from a list.", 'Every value is a whole number, so it can be added up.',
    'Every value is a date, so it can be sorted by date.', 'Every value is an email address.', 'Table name',
    'Who can see and change it', 'Import 4,340 rows'], placeholder: 'Find a column' },
  { name: 'import-columns-headingless', query: 'page=import&upload=1&headings=no', words: ['Check the columns',
    '4,341 rows', 'The first row is the headings', 'Import 4,341 rows'],
  fields: [['Name for Column 1', 'Column 1'], ['Name for Column 6', 'Column 6']] },
  { name: 'import-sheet', query: 'page=import&upload=1&file=workbook', words: ['Which sheet?', 'Venues', 'Notes'] },
  { name: 'import-too-many', query: 'page=import&upload=1&file=tooMany', words: ['This file has 310,000 rows; a table '
    + "holds up to 250,000. Remove rows you don't need, or split the file and import each part into its own table."] },
  { name: 'import-unsupported', query: 'page=import&upload=1&file=unsupported',
    words: ["This file isn't a CSV or Excel file.", 'Where is the list?'] },
  { name: 'import-unreadable', query: 'page=import&upload=1&file=unreadable',
    words: ["We couldn't read this file. Save it again as .xlsx or .csv and try once more."] },
  { name: 'import-into', query: 'page=import&into=1&upload=1', words: ['Adding rows to', 'Venues',
    'Import 4,340 rows', '4 columns have no match in Venues.',
    'Choose a column for each, or New column. Unmatched columns are left out.'],
  wideWords: ['In your file', 'Goes into', 'First values'],
  chosen: [['Where Venue goes', "Don't import"], ['Where Town goes', 'Town']] },
  { name: 'card-table', query: 'page=card&card=table', words: ['Venues', '4,340 rows · Whole team', 'Open table'] },
  { name: 'card-view', query: 'page=card&card=view', words: ['View: To research', 'Open table'] },
  { name: 'card-project', query: 'page=card&card=project', words: ['This table is only for the', 'Public sector',
    'project. Ask someone in it to add you.'] },
  { name: 'card-deleted', query: 'page=card&card=deleted', words: ['This table was deleted.'] },
  { name: 'card-cant-open', query: 'page=card&card=hidden', words: ["You can't open this table."] },
  { name: 'tables-off', query: 'page=list&tables=off', words: ['404'] },
]

const look = (page, text) => page.getByText(text, { exact: false }).locator('visible=true').first()
  .waitFor({ timeout: 60_000 })
const upload = (page, name, mimeType = 'text/csv') => page.locator('input[type="file"]').setInputFiles({
  name, mimeType, buffer: Buffer.from('Venue,Town\nThe Copper Kettle,Hollowmere\n'),
})
const transfer = (page) => page.evaluate(() => {
  const fixture = window.tablesFixture.transfer
  return { starts: fixture.started(), exports: fixture.exports(), restoredColumns: fixture.restoredColumns() }
})

/** Editing the header row starts another preview, which would replace the pending import. */
const startReviewedImport = async (page, rows, checked) => {
  const headings = page.getByRole('switch', { name: 'The first row is the headings', exact: true })
  const submit = page.getByRole('button', { name: `Import ${rows} rows`, exact: true })
  const preview = await page.evaluate(() => window.tablesFixture.transfer.previews())
  assert.equal(await headings.isEnabled(), true)
  await page.evaluate(() => window.tablesFixture.holdWrites())
  try {
    await submit.click()
    await page.locator('button[aria-busy="true"]').filter({ hasText: `Import ${rows} rows` }).waitFor()
    assert.equal(await submit.isDisabled(), true)
    assert.equal(await headings.isDisabled(), true)
    assert.equal(await headings.getAttribute('aria-checked'), String(checked))
    assert.deepEqual(await page.evaluate(() => window.tablesFixture.transfer.previews()), preview)
  } finally {
    await page.evaluate(() => window.tablesFixture.releaseWrites())
  }
}

/** From an upload to Open table, with the team's first import, a rename, a type change and skipped rows. */
const importJourney = async (page, output, width) => {
  await page.goto(`${fixture}?page=import&run=skipped&firstImport=1`)
  await upload(page, 'notes.pdf', 'application/pdf')
  await look(page, "This file isn't a CSV or Excel file.")
  await upload(page, 'Venues master.csv')
  await look(page, 'Check the columns')
  await page.getByRole('button', { name: 'Include none' }).click()
  await look(page, '0 of 6 columns')
  const required = page.getByRole('alert').filter({ hasText: /^Choose at least one column to import\.$/ })
  await page.getByRole('button', { name: 'Import 4,340 rows', exact: true }).click()
  await required.waitFor()
  assert.deepEqual((await transfer(page)).starts, [])
  await page.getByRole('button', { name: 'Include all' }).click()
  await look(page, '6 of 6 columns')
  await required.waitFor({ state: 'hidden' })
  await page.getByPlaceholder('Find a column').fill('sea')
  assert.equal(await page.getByTestId('import-column').count(), 1)
  await page.getByPlaceholder('Find a column').fill('')
  await page.getByRole('switch', { name: 'Import Notes' }).click()
  await look(page, '5 of 6 columns')
  await page.getByLabel('Name for Venue').fill('Name')
  await page.getByLabel('Type of Opened').selectOption('text')
  if (width === 390) {
    await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'import-cards-390.png') })
  }
  await startReviewedImport(page, '4,340', true)
  await look(page, 'Getting Tables ready for your team…')
  assert.equal(await page.getByRole('switch', { name: 'The first row is the headings' }).isDisabled(), true)
  await look(page, 'Importing…')
  await look(page, 'You can leave this page; the import carries on.')
  await look(page, 'of 4,340 rows')
  await page.locator('main[data-fixture-search*="import="]').waitFor()
  await look(page, '4,318 rows imported')
  await look(page, 'into Venues master.')
  await look(page, '22 rows were skipped')
  await page.getByRole('button', { name: 'See why' }).click()
  await look(page, 'about 40')
  // Each reason says what its column takes, from the column's type.
  for (const reason of ['Capacity takes whole numbers.', 'Email takes an email address.',
    'That is longer than Name allows.']) await look(page, reason)
  assert.equal(await page.getByText("That value doesn't fit this column.").count(), 0)
  await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `import-done-${width}.png`) })
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download the skipped rows' }).click()
  const saved = await download
  assert.equal(saved.suggestedFilename(), 'Venues master skipped rows.csv')
  const csv = await readFile(await saved.path(), 'utf8')
  assert.match(csv, /\r\n14,Capacity,about 40,Capacity takes whole numbers\.\r\n/)
  assert.match(csv, /,Email,bookings at gull,Email takes an email address\.\r\n/)
  const { starts } = await transfer(page)
  const mapping = starts.at(-1).mapping
  assert.equal(starts.length, 3, 'two starts met the database being made; the third went through')
  assert.equal(starts.at(-1).name, 'Venues master')
  assert.deepEqual(mapping.map((entry) => entry.heading), ['Venue', 'Town', 'Seats', 'Opened', 'Email'])
  assert.deepEqual(mapping[0].column, { name: 'Name', kind: 'text', options: { format: 'plain' } })
  assert.equal(mapping[3].column.kind, 'text')
  await page.getByRole('button', { name: 'Open table' }).click()
  await page.locator(`main[data-fixture-path="/knowledge-base/tables/${CREATED}"]`).waitFor()
}

/** A file without a heading row: the switch reads it again, the first row counts, the columns are named by place. */
const headinglessJourney = async (page) => {
  await page.goto(`${fixture}?page=import&upload=1`)
  await look(page, 'Import 4,340 rows')
  const headings = page.getByRole('switch', { name: 'The first row is the headings' })
  assert.equal(await headings.getAttribute('aria-checked'), 'true', 'on by default')
  await headings.click()
  await page.locator('main[data-fixture-search*="headings=no"]').waitFor()
  await look(page, 'Import 4,341 rows')
  assert.equal(await page.getByLabel('Name for Column 1').inputValue(), 'Column 1')
  await page.getByLabel('Name for Column 2').fill('Town')
  await startReviewedImport(page, '4,341', false)
  await look(page, 'rows imported')
  const { starts } = await transfer(page)
  assert.equal(starts.length, 1)
  const start = starts.at(-1)
  assert.equal(start.source.firstRowIsHeadings, false)
  assert.deepEqual(start.mapping.slice(0, 2).map((entry) => [entry.source, entry.heading, entry.column.name]),
    [[0, '', 'Column 1'], [1, '', 'Town']])
}

/** A workbook asks which sheet, rows into a table that exists match its columns, and a stopped import says so. */
const importChoices = async (page) => {
  await page.goto(`${fixture}?page=import&upload=1&file=workbook`)
  await page.getByRole('button', { name: 'Notes' }).click()
  await page.locator('main[data-fixture-search*="sheet=Notes"]').waitFor()
  await look(page, 'Check the columns')
  await page.goto(`${fixture}?page=import&into=1&upload=1`)
  await look(page, 'Adding rows to')
  // New column is a choice for every file column.
  const targets = page.getByLabel(/^Where .+ goes$/)
  assert.equal(await targets.count(), 6)
  for (const target of await targets.all()) {
    assert.ok((await target.locator('option').allTextContents()).includes('New column'))
  }
  await look(page, '4 columns have no match in Venues.')
  await page.getByLabel('Where Email goes').selectOption({ label: 'Email' })
  await page.getByLabel('Where Notes goes').selectOption({ label: 'New column' })
  await look(page, '3 columns have no match in Venues.')
  await startReviewedImport(page, '4,340', true)
  await look(page, 'rows imported')
  const { starts } = await transfer(page)
  assert.equal(starts.length, 1)
  assert.equal(starts.at(-1).intoTable, VENUES)
  assert.deepEqual(starts.at(-1).mapping.map((entry) => entry.into ?? entry.column.name), ['town', 'email', 'Notes'])
  await page.goto(`${fixture}?page=import&upload=1&run=failed`)
  await page.getByRole('button', { name: 'Import 4,340 rows' }).click()
  await look(page, "We couldn't read this file.")
  await look(page, '3,000 rows were imported before it stopped; they stay in the table.')
}

/** Hold the debounce so the bar and the last read deliberately disagree. */
const exportPendingSearch = async page => {
  await page.goto(`${fixture}?page=table&view=${VIEW}`)
  await look(page, '3,255 of 4,340 rows')
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 5000))
  const dialog = page.getByTestId('table-export')
  const filtered = { version: '0', mode: 'records', from: 'venues', take: 200, search: 'Gull',
    where: { kind: 'predicate', field: 'researched', op: 'eq', value: false } }
  const send = async () => {
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Export', exact: true }).dispatchEvent('click')
    await download
  }
  try {
    await page.getByPlaceholder('Search this table').fill('Gull')
    await page.getByRole('button', { name: 'Export these rows', exact: true }).dispatchEvent('click')
    await dialog.getByText('The rows showing', { exact: true }).waitFor()
    assert.equal(await dialog.getByText('The rows showing (3,255)').count(), 0)
    await send()
    const { rowQueries } = await page.evaluate(() => window.tablesFixture.rowActivity())
    assert.ok(rowQueries.length > 0 && rowQueries.every(query => !query.search))
    assert.deepEqual((await transfer(page)).exports, [{ format: 'xlsx', query: filtered }])
  } finally {
    await page.clock.resume()
  }
  await dialog.waitFor({ state: 'detached' })
  await look(page, '543 of 4,340 rows')
  await page.getByRole('button', { name: 'Export these rows', exact: true }).click()
  await dialog.getByText('The rows showing (543)', { exact: true }).waitFor()
  await page.evaluate(async id => {
    window.tablesFixture.remoteRemoveView(id)
    await window.tablesFixture.refreshVenues()
  }, VIEW)
  await page.getByRole('tab', { name: 'To research', exact: true, includeHidden: true }).waitFor({ state: 'detached' })
  await dialog.getByText('The rows showing', { exact: true }).waitFor()
  await send()
  assert.deepEqual((await transfer(page)).exports, [
    { format: 'xlsx', query: filtered }, { format: 'xlsx', query: filtered },
  ])
}

/** A sort changes the output even when all 4,340 rows match. Hiding a column does too. */
const exportViewJourney = async (page, width) => {
  const rows = page.getByRole('button', { name: 'Export these rows', exact: true })
  const exportFile = async () => {
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export', exact: true }).click()
    await download
    await page.getByTestId('table-export').waitFor({ state: 'detached' })
  }
  await page.goto(`${fixture}?page=table`)
  await page.getByRole('button', { name: 'Sort', exact: true }).click()
  await page.getByRole('button', { name: 'Add a sort' }).click()
  const sort = page.getByTestId('sort-row')
  await sort.getByLabel('Sort by', { exact: true }).selectOption('town')
  await sort.getByLabel('Order', { exact: true }).selectOption('desc')
  await page.keyboard.press('Escape')
  await rows.click()
  await look(page, 'The rows showing (4,340)')
  await exportFile()
  const query = { version: '0', mode: 'records', from: 'venues', take: 200 }
  const sorted = { format: 'xlsx', query: { ...query, order: [{ by: 'town', dir: 'desc' }] } }
  assert.deepEqual((await transfer(page)).exports, [sorted])
  await rows.click()
  // ChoiceGroup's real radio covers the card, including its text.
  const dialog = page.getByTestId('table-export')
  const showing = dialog.getByRole('radio', { name: 'The rows showing (4,340)', exact: true })
  const whole = dialog.getByRole('radio', { name: 'The whole table', exact: true })
  await showing.waitFor()
  assert.equal(await showing.isChecked(), true)
  await whole.check()
  assert.equal(await showing.isChecked(), false)
  await exportFile()
  assert.deepEqual((await transfer(page)).exports, [sorted, { format: 'xlsx' }])
  if (width === 390) return

  await page.goto(`${fixture}?page=table`)
  await page.getByRole('button', { name: 'Options for the column Email', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Hide', exact: true }).click()
  await rows.click()
  await look(page, 'The rows showing (4,340)')
  await exportFile()
  assert.deepEqual((await transfer(page)).exports, [{
    format: 'xlsx', query: { ...query, select: ['name', 'town', 'category', 'capacity', 'researched'] },
  }])
}

/** Export from More, from Export these rows beside the count, and from the grid's Export selected. */
const exportJourney = async (page, output, width) => {
  await page.goto(`${fixture}?page=table&open=More&then=Export`)
  // Nothing narrows the table: no choice of rows, just the whole table and its count.
  await look(page, 'The whole table (4,340 rows)')
  assert.equal(await page.getByText('The rows showing').count(), 0)
  await page.screenshot({ animations: 'disabled', path: resolve(output, `export-${width}.png`) })
  await page.getByText('CSV', { exact: true }).click()
  let download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await download
  assert.deepEqual((await transfer(page)).exports.at(-1), { format: 'csv' })
  await page.goto(`${fixture}?page=table&view=${VIEW}`)
  await page.getByRole('button', { name: 'Export these rows' }).click()
  await look(page, 'The rows showing (')
  download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await download
  const showing = (await transfer(page)).exports.at(-1)
  assert.equal(showing.format, 'xlsx')
  assert.deepEqual(showing.query.where, { kind: 'predicate', field: 'researched', op: 'eq', value: false })
  if (width === 390) return
  await page.goto(`${fixture}?page=table`)
  // The row's tick shows on hover; a click on the box itself is what a person's pointer makes.
  for (const label of ['Select row 1', 'Select row 2']) {
    await page.getByLabel(label, { exact: true }).evaluate((box) => box.click())
  }
  await page.getByRole('button', { name: 'Export selected' }).click()
  await look(page, 'The ticked rows (2)')
  await page.getByTestId('table-export').getByRole('button', { name: 'Cancel' }).click()
  await page.getByTestId('table-export').waitFor({ state: 'detached' })
  assert.deepEqual((await transfer(page)).exports, [])
  for (const label of ['Select row 1', 'Select row 2']) {
    assert.equal(await page.getByLabel(label, { exact: true }).isChecked(), true)
  }
  await page.getByRole('button', { name: 'Export selected' }).click()
  await look(page, 'The ticked rows (2)')
  download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await download
  assert.deepEqual((await transfer(page)).exports.at(-1).query.where,
    { kind: 'predicate', field: 'id', op: 'in', values: ['r-1', 'r-2'] })
}

/** History names each change in a sentence; Show these rows filters the grid; Restore puts a column back. */
const historyJourney = async (page, output, width) => {
  await page.goto(`${fixture}?page=table&history=full&open=More&then=History`)
  for (const words of ['Asha Vellacott changed Category of', 'The Copper Kettle', 'Food → Drink',
    'Scout changed Researched in', '120 rows', 'Scout deleted 14 rows', 'Scout removed the column Fax',
    'Miro Tannick imported 4,318 rows']) await look(page, words)
  await page.screenshot({ animations: 'disabled', path: resolve(output, `history-${width}.png`) })
  await page.getByTestId('history-entry').filter({ hasText: 'removed the column Fax' })
    .getByRole('button', { name: 'Restore' }).click()
  await look(page, 'Restored.')
  assert.equal((await transfer(page)).restoredColumns, 1)
  await page.getByTestId('history-entry').filter({ hasText: '120 rows' })
    .getByRole('button', { name: 'Show these rows' }).click()
  await look(page, 'Filter · 1')
  await page.goto(`${fixture}?page=table&history=full&open=More&then=History`)
  await page.getByRole('button', { name: 'The Copper Kettle', exact: true }).click()
  await page.locator(`main[data-fixture-path="/knowledge-base/tables/${VENUES}/rows/r-1"]`).waitFor()
  for (const write of ['restoreConflict', 'ok']) {
    await page.goto(`${fixture}?page=table&history=full&write=${write}&open=More&then=History`)
    await page.getByTestId('history-entry').filter({ hasText: 'Scout deleted 14 rows' })
      .getByRole('button', { name: 'Restore', exact: true }).click()
    if (write === 'restoreConflict') {
      await page.getByText('Restored 13 of 14.', { exact: true }).waitFor()
      await page.getByText('Another row already has this value.', { exact: true }).waitFor()
      assert.equal(await page.getByText('Restored.', { exact: true }).count(), 0)
    } else {
      await page.getByText('Restored.', { exact: true }).waitFor()
    }
    const requests = await page.evaluate(id => window.tablesFixture.writes(id), VENUES)
    assert.deepEqual(requests, [{ mode: 'restore', table: 'venues',
      ids: Array.from({ length: 14 }, (_, index) => `deleted-venue-${index + 1}`) }])
    const restored = await page.evaluate(([id, ids]) =>
      ids.filter(rowId => window.tablesFixture.row(id, rowId)), [VENUES, requests[0].ids])
    assert.deepEqual(restored, requests[0].ids.slice(write === 'restoreConflict' ? 1 : 0))
  }
}

/** Switched off, the section's routes are not found and the card shows nothing. */
const offJourney = async (page) => {
  await page.goto(`${fixture}?page=import&tables=off`)
  await look(page, '404')
  await page.goto(`${fixture}?page=card&tables=off`)
  await page.locator('main[data-fixture-path="/card"]').waitFor()
  assert.equal(await page.getByTestId('table-card').count(), 0)
}

/** Each journey at each width; `attempt` records a failure with a picture and goes on to the next. */
export const transferJourneys = async (browser, { attempt, fixturePage, output }) => {
  fixture = fixturePage
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ acceptDownloads: true, hasTouch: width === 390, locale: 'en-GB',
      viewport: { height: width === 390 ? 844 : 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await attempt(`journey-import-${width}`, page, () => importJourney(page, output, width))
    await attempt(`journey-headingless-${width}`, page, () => headinglessJourney(page))
    await attempt(`journey-import-choices-${width}`, page, () => importChoices(page))
    await attempt(`journey-export-${width}`, page, () => exportJourney(page, output, width))
    await attempt(`journey-export-view-${width}`, page, () => exportViewJourney(page, width))
    await attempt(`journey-history-${width}`, page, () => historyJourney(page, output, width))
    await attempt(`journey-off-${width}`, page, () => offJourney(page))
    await attempt(`journey-export-search-${width}`, page, () => exportPendingSearch(page))
    await attempt(`page-errors-transfer-${width}`, null, async () => {
      assert.deepEqual(errors, [], `page errors in the transfer journeys at ${width}px`)
    })
    await context.close()
  }
}
