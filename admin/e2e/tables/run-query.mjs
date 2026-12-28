import assert from 'node:assert/strict'
import { resolve } from 'node:path'

/**
 * The query half of the Tables journeys (UI3a and its polish), over
 * ./mock-query.ts: the bar's popovers, Save as a view, a full table, every
 * outcome of a question and what the panel says after Run, at 1280 px, and
 * Ask a question and a filter on a phone.
 */
const VIEW = '7c000000-0000-4000-8000-000000000001'
const TOWN_MENU = encodeURIComponent('Options for the column Town')
/** Set by `queryRuns`: the fixture page, where pictures go, and the shared wait for words. */
let FIXTURE = ''
let output = ''
let see = async () => undefined
/** Ask a question as far as Run, through the fixture's `draft=` outcome. */
const ask = async (page, draft, question = 'How many food venues have an email?') => {
  await page.goto(`${FIXTURE}?page=table&draft=${draft}`)
  await page.getByRole('button', { name: 'Ask a question' }).locator('visible=true').first().click()
  await page.getByLabel('Your question').fill(question)
  await page.getByTestId('ask-submit').click()
}

/** Yes or no needs no value: a condition's remove sits on its operator's line, not alone under it. */
const removeOnOperatorLine = async (page) => {
  const operator = await page.getByLabel('How it compares').locator('visible=true').first().boundingBox()
  const remove = await page.getByRole('button', { name: 'Remove this condition' }).locator('visible=true').first()
    .boundingBox()
  assert.ok(operator && remove && Math.abs((remove.y + remove.height / 2) - (operator.y + operator.height / 2)) < 12,
    'the remove button is on the operator\'s line')
}

/** After Run: the "This will…" sentence and Run are gone. */
const askedOnce = async (page) => {
  assert.equal(await page.getByTestId('ask-read-back').count(), 0, 'the read-back stays after Run')
  assert.equal(await page.getByTestId('ask-run').count(), 0, 'Run stays after Run')
}

/** Save as a view: only when what is showing differs from the tab that is selected. */
const saveViewJourney = async (page) => {
  const save = () => page.getByRole('button', { name: 'Save as a view' })
  await page.goto(`${FIXTURE}?page=table`)
  await page.getByPlaceholder('Search this table').fill('kettle')
  await see(page, 'of 4,340 rows')
  assert.equal(await save().count(), 0, 'a search alone is not a view')
  await page.goto(`${FIXTURE}?page=table&view=${VIEW}`)
  await see(page, 'Filter · 1')
  assert.equal(await save().count(), 0, 'an unchanged saved view')
  await page.getByRole('button', { name: 'Sort', exact: true }).click()
  await page.getByRole('button', { name: 'Add a sort' }).click()
  await page.keyboard.press('Escape')
  await save().waitFor()
  await page.screenshot({ animations: 'disabled', path: resolve(output, 'table-view-changed-1280.png') })
  await page.goto(`${FIXTURE}?page=table&view=${VIEW}&open=Filter · 1`)
  await see(page, 'Show rows that match')
  await removeOnOperatorLine(page)
}

// The URL selects the view. Its search input stays mounted across route
// transitions, so an actionable input alone cannot tell us which view owns it.
const selectView = async (page, name) => {
  await page.getByRole('tab', { name, exact: true }).click()
  await page.getByRole('tab', { name, exact: true, selected: true }).waitFor()
}

/** A temporary change belongs to one visit to a tab, even if the next tab is left untouched. */
const reopenView = async (page) => {
  const count = text => page.getByTestId('table-bar').getByText(text, { exact: true }).waitFor()
  const save = page.getByRole('button', { name: 'Save as a view', exact: true })
  const search = page.getByPlaceholder('Search this table')
  await page.goto(`${FIXTURE}?page=table&view=${VIEW}`)
  await count('3,255 of 4,340 rows')
  await search.fill('missing venue')
  await page.getByRole('button', { name: 'Clear the filter', exact: true }).click()
  await save.waitFor()
  await count('4,340 rows')
  await selectView(page, 'To research')
  await save.waitFor()
  await selectView(page, 'Hollowmere only')
  await count('1,085 of 4,340 rows')
  await selectView(page, 'To research')
  await count('3,255 of 4,340 rows')
  assert.equal(await save.count(), 0)
  await page.getByRole('button', { name: 'Filter · 1', exact: true }).waitFor()

  await selectView(page, 'All rows')
  await count('4,340 rows')
  await search.fill('another missing venue')
  await count('0 of 4,340 rows')
  await selectView(page, 'Hollowmere only')
  await count('1,085 of 4,340 rows')
  await selectView(page, 'All rows')
  await count('4,340 rows')
  assert.equal(await search.inputValue(), '')
  const { rowQueries, mutations } = await page.evaluate(() => window.tablesFixture.rowActivity())
  assert.ok(rowQueries.some(query => query.search === 'another missing venue' && !query.where),
    'All rows sent the new search without the previous view’s filter')
  const townQueries = rowQueries.filter(query => query.where?.field === 'town')
  assert.ok(townQueries.length > 0 && townQueries.every(query => !query.search), 'no previous search on the new tab')
  assert.ok(mutations.every(path => path.endsWith('/query')), 'switching tabs never writes a view')
}

/** A rename or footer setting must neither save nor discard a temporary search. */
const editView = async page => {
  const action = async (name, view = 'To research') => {
    await page.getByRole('button', { name: `Options for the view ${view}`, exact: true }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const search = page.getByPlaceholder('Search this table')
  const dialog = page.getByRole('dialog', { name: 'Rename this view' })
  const name = dialog.getByRole('textbox')
  const writes = () => page.evaluate(() => window.tablesFixture.viewUpdates())
  const unavailable = "Tables can't be reached just now. Try again in a minute."
  await page.goto(`${FIXTURE}?page=table&view=${VIEW}&recover=view`)
  await page.getByRole('button', { name: 'Sort', exact: true }).click()
  await page.getByRole('button', { name: 'Add a sort' }).click()
  await page.keyboard.press('Escape')
  const save = page.getByRole('button', { name: 'Save as a view', exact: true })
  await save.waitFor()
  await search.fill('Gull')
  await action('Update with what is showing')
  await see(page, unavailable)
  await action('Rename')
  await name.waitFor()
  assert.equal(await dialog.getByText(unavailable).count(), 0)
  await name.fill('Discard me')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await action('Rename')
  assert.equal(await name.inputValue(), 'To research')
  assert.equal((await writes()).length, 1)
  await name.fill('Scout list')
  await dialog.getByRole('button', { name: 'Rename' }).click()
  const renamed = page.getByRole('tab', { name: 'Scout list', exact: true })
  await renamed.waitFor()
  assert.equal(await search.inputValue(), 'Gull')
  assert.deepEqual((await writes())[1], { viewId: VIEW, update: { name: 'Scout list' } })

  await page.getByTestId('footer-capacity').click()
  await page.getByRole('menuitemradio', { name: 'Total' }).click()
  await page.getByTestId('footer-capacity').getByText('Total', { exact: true }).waitFor()
  assert.equal(await search.inputValue(), 'Gull')
  await save.waitFor()
  await action('Update with what is showing', 'Scout list')
  await save.waitFor({ state: 'detached' })
  const updates = await writes()
  assert.deepEqual(updates.map(item => item.viewId), [VIEW, VIEW, VIEW, VIEW])
  assert.deepEqual(Object.keys(updates[2].update), ['layout'])
  assert.equal(updates[0].update.query.search, 'Gull')
  assert.deepEqual(updates[3].update.query, updates[0].update.query)
  assert.deepEqual(updates[3].update.layout, updates[2].update.layout)

  await page.getByRole('button', { name: 'Filter · 1', exact: true }).click()
  await page.getByTestId('filter-editor').waitFor()
  await page.getByRole('tab', { name: 'Hollowmere only', exact: true }).dispatchEvent('click')
  await page.getByRole('tab', { name: 'Hollowmere only', exact: true, selected: true }).waitFor()
  await page.getByTestId('filter-editor').waitFor({ state: 'detached' })
  assert.equal(await search.inputValue(), '')
  await selectView(page, 'Scout list')
  await page.getByTestId('table-bar').getByText('543 of 4,340 rows', { exact: true }).waitFor()
  assert.equal(await search.inputValue(), 'Gull')
  assert.equal((await writes()).length, 4)

  // Another person removes the tab under a confirmation. It must never
  // reappear for the next saved view.
  await action('Delete', 'Scout list')
  const confirm = page.getByTestId('confirm-dialog-confirm')
  await confirm.waitFor()
  await page.evaluate(async id => {
    window.tablesFixture.remoteRemoveView(id)
    await window.tablesFixture.refreshVenues()
  }, VIEW)
  await renamed.waitFor({ state: 'detached' })
  await confirm.waitFor({ state: 'detached' })
  await selectView(page, 'Hollowmere only')
  assert.equal(await confirm.count(), 0)
  const { mutations } = await page.evaluate(() => window.tablesFixture.readActivity())
  assert.equal(mutations.filter(path => !path.endsWith('/query')).length, 4)
}

/** A full table: Add row, the grid's add line and Import rows are off; the line above the grid says why. */
const fullJourney = async (page) => {
  await page.goto(`${FIXTURE}?page=table&full=1`)
  await see(page, 'This table has reached 250,000 rows.')
  assert.equal(await page.getByRole('button', { name: 'Add row' }).first().isDisabled(), true, 'Add row')
  assert.equal(await page.getByTestId('grid-add-line').isDisabled(), true, 'the add line')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  const importRows = page.getByRole('menuitem', { name: 'Import rows' })
  assert.equal(await importRows.isDisabled() || await importRows.getAttribute('aria-disabled') === 'true', true,
    'Import rows')
  await page.screenshot({ animations: 'disabled', path: resolve(output, 'grid-full-menu-1280.png') })
  await page.keyboard.press('Escape')
}

/** The bar's popovers, saving a view and every outcome of a question, at 1280 px. */
const queryJourneys = async (page) => {
  // A filter built by clicking narrows the grid as it is made, and can be kept as a view.
  await page.goto(`${FIXTURE}?page=table`)
  await page.getByRole('button', { name: 'Filter', exact: true }).click()
  await page.getByRole('button', { name: 'Add a condition' }).first().click()
  await page.getByLabel('Column', { exact: true }).selectOption('town')
  await page.getByLabel('Value', { exact: true }).fill('Hollowmere')
  await see(page, 'Match capitals')
  await see(page, '1,085 of 4,340 rows')
  await see(page, 'Filter · 1')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Save as a view' }).click()
  await see(page, 'It keeps this filter for you and your team.')
  await page.getByTestId('save-view').getByLabel('Name').fill('Hollowmere venues')
  await page.getByTestId('save-view').getByRole('button', { name: 'Save as a view' }).click()
  await page.getByRole('tab', { name: 'Hollowmere venues', selected: true }).waitFor()
  await page.locator('main[data-fixture-search*="view="]').waitFor()
  // A summary groups the rows and names its measure in Summarise's words.
  await page.goto(`${FIXTURE}?page=table`)
  await page.getByRole('button', { name: 'Summarise', exact: true }).click()
  await page.getByRole('button', { name: 'Add a column to group by' }).click()
  await page.getByLabel('Group by', { exact: true }).selectOption('town')
  await see(page, 'Showing a summary.')
  await see(page, 'Saltwick')
  await see(page, '4 groups')
  // A count: read back first, nothing on the grid moves before Run, and the answer stays in the panel.
  await ask(page, 'count')
  await see(page, 'This will count the rows where Category is Food and Email is filled in.')
  await see(page, '4,340 rows')
  assert.equal(await page.getByRole('button', { name: 'Filter', exact: true }).count(), 1)
  await page.getByTestId('ask-run').click()
  await see(page, '1,157 rows where Category is Food and Email is filled in.')
  await see(page, '4,340 rows')
  // After Run the read-back and Run give way to the answer, with Change it, Export and Show these rows.
  await askedOnce(page)
  for (const name of ['Change it', 'Export these rows', 'Show these rows']) {
    await page.getByTestId('ask-panel').getByRole('button', { name, exact: true }).waitFor()
  }
  await page.screenshot({ animations: 'disabled', path: resolve(output, 'query-ask-answer-1280.png') })
  await page.getByTestId('ask-show-rows').click()
  await see(page, '1,157 of 4,340 rows')
  await see(page, 'Filter · 2')
  // Editing the question brings back the unasked state.
  await page.getByLabel('Your question').fill('How many food venues have a phone?')
  assert.equal(await page.getByTestId('ask-answer').count(), 0)
  await page.getByTestId('ask-submit').waitFor()
  // Rows: Run shows them in the grid, and the panel says what it is showing.
  await ask(page, 'rows')
  await see(page, 'This will show the rows where Town is hollowmere. Sorted by Capacity, largest first.')
  await page.getByTestId('ask-run').click()
  await see(page, 'Showing the rows where Town is hollowmere. Sorted by Capacity, largest first.')
  await see(page, '1,085 of 4,340 rows')
  await askedOnce(page)
  await page.screenshot({ animations: 'disabled', path: resolve(output, 'query-ask-shown-1280.png') })
  // Change it opens the builder on the same plan.
  await page.getByTestId('ask-change').click()
  for (const words of ['Rows where', 'Summarise by', 'Show columns']) await see(page, words)
  await page.getByTestId('builder-run').click()
  await see(page, '1,085 of 4,340 rows')
  await see(page, 'Filter · 1')
  await see(page, 'Showing the rows where Town is hollowmere.')
  // The model's reason, the builder untouched; no answer, the builder open.
  await ask(page, 'cannot', 'When does it open?')
  await see(page, 'There is no column for opening hours.')
  await see(page, 'Rows where')
  await ask(page, 'unavailable')
  await see(page, "We couldn't work this out just now. Build it by hand instead.")
  await see(page, 'Rows where')
  // Too deep for the builder: it stays as code; Edit as code says what is wrong in sentences.
  await ask(page, 'deep')
  await page.getByRole('button', { name: 'Change it' }).click()
  await see(page, 'It stays as code')
  await page.getByRole('button', { name: 'More for this question' }).click()
  await page.getByRole('menuitem', { name: 'Edit as code (advanced)' }).click()
  await page.getByTestId('code-editor').locator('textarea').fill(JSON.stringify({ version: '0', mode: 'records',
    from: 'venues', take: 200, where: { kind: 'predicate', field: 'emial', op: 'isNull' } }))
  await page.getByRole('button', { name: 'Apply' }).click()
  await see(page, 'There is no column called “emial”')
  // Build it by hand without asking anything.
  await page.goto(`${FIXTURE}?page=table&open=Ask a question`)
  await page.getByRole('button', { name: 'Build it by hand' }).click()
  await see(page, 'This will show the rows.')
  // A type change says what it would empty before it is saved.
  await page.goto(`${FIXTURE}?page=table&preview=empties&open=${TOWN_MENU}&then=Edit column`)
  await page.getByText('Whole number', { exact: true }).click()
  await see(page, "38 values aren't whole numbers and will be emptied.")
  await page.getByRole('button', { name: 'Change and empty 38 values' }).waitFor()
  await page.goto(`${FIXTURE}?page=table&preview=converts&open=${TOWN_MENU}&then=Edit column`)
  await page.getByText('Whole number', { exact: true }).click()
  await see(page, 'All 4,340 values convert.')
  // An agent at work: the line names it, and See what changed is the way to History.
  await page.goto(`${FIXTURE}?page=table&live=agent`)
  await see(page, 'Scout is updating this table')
  await page.getByRole('button', { name: 'See what changed' }).click()
}

/** A project visit can copy the saved view's team address. Never use the system clipboard here. */
const copyView = async page => {
  const table = '7b000000-0000-4000-8000-000000000001'
  for (const refused of [true, false]) {
    await page.goto(`${FIXTURE}?page=table&project=events&view=${VIEW}&open=More`)
    const item = page.getByRole('menuitem', { name: 'Copy link', exact: true })
    await item.waitFor()
    await page.evaluate(refuse => {
      window.copiedLinks = []
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async link => {
          window.copiedLinks.push(link)
          if (refuse) throw new DOMException('Clipboard unavailable', 'NotAllowedError')
        },
      } })
    }, refused)
    await item.click()
    await see(page, refused ? 'Couldn’t copy the link.' : 'Link copied')
    if (refused) assert.equal(await page.getByText('Link copied', { exact: true }).count(), 0)
    assert.deepEqual(await page.evaluate(() => window.copiedLinks), [
      `${new URL(FIXTURE).origin}/knowledge-base/tables/${table}?view=${VIEW}`,
    ])
    assert.match(await page.locator('main').getAttribute('data-fixture-path'), /^\/projects\/[^/]+\/docs\/tables\//)
    assert.deepEqual(await page.evaluate(() => window.tablesFixture.viewUpdates()), [])
  }
}

/** Ask a question in its full-height sheet, and a filter in the bar, at 390 px. */
const phoneQueryJourneys = async (browser) => {
  const context = await browser.newContext({ hasTouch: true, locale: 'en-GB', viewport: { height: 844, width: 390 } })
  const page = await context.newPage()
  await reopenView(page)
  await copyView(page)
  await ask(page, 'count')
  await see(page, 'This will count the rows where Category is Food and Email is filled in.')
  await page.getByTestId('ask-run').click()
  await see(page, '1,157 rows where Category is Food and Email is filled in.')
  await askedOnce(page)
  await page.screenshot({ animations: 'disabled', path: resolve(output, 'query-ask-answer-390.png') })
  await page.getByTestId('ask-show-rows').click()
  await page.getByTestId('ask-panel').waitFor({ state: 'detached' })
  await see(page, 'Filter · 2')
  await see(page, '1,157 of 4,340 rows')
  await page.waitForTimeout(300)
  await page.screenshot({ animations: 'disabled', path: resolve(output, 'query-ask-shown-rows-390.png') })
  await page.goto(`${FIXTURE}?page=table`)
  await page.getByRole('button', { name: 'Filter', exact: true }).click()
  await page.getByRole('button', { name: 'Add a condition' }).first().click()
  await page.getByLabel('Column', { exact: true }).selectOption('researched')
  await page.getByLabel('How it compares').selectOption('isNo')
  await see(page, 'Filter · 1')
  await removeOnOperatorLine(page)
  await page.screenshot({ animations: 'disabled', path: resolve(output, 'query-filter-built-390.png') })
  await context.close()
}

/** Each journey; `attempt` records a failure with a picture and goes on to the next. */
export const queryRuns = async (browser, page, options) => {
  FIXTURE = options.fixturePage
  output = options.output
  see = options.see
  const { attempt } = options
  await attempt('journey-query', page, () => queryJourneys(page))
  await attempt('journey-save-view', page, () => saveViewJourney(page))
  await attempt('journey-reopen-view', page, () => reopenView(page))
  await attempt('journey-edit-view', page, () => editView(page))
  await attempt('journey-copy-view', page, () => copyView(page))
  await attempt('journey-full', page, () => fullJourney(page))
  await attempt('journey-phone-query', null, () => phoneQueryJourneys(browser))
}
