import assert from 'node:assert/strict'

/** Retry repeats just the failed GETs in the current team/project, including the bin read. */
export async function checkListRecovery(page, fixture) {
  const alert = page.getByRole('alert').filter({ hasText: "That didn't work. Try again in a moment." })
  const deleted = page.getByRole('link', { name: 'Recently deleted', exact: true })
  const text = name => page.getByText(name, { exact: true })
  for (const [query, list, bin] of [
    ['recover=both', 2, 2],
    ['recover=list&project=events', 2, 1],
    ['recover=bin', 1, 2],
    ['recover=bin&page=deleted&admin=1', 0, 2],
  ]) {
    const inBin = query.includes('page=deleted')
    await page.goto(`${fixture}?${query}`)
    await alert.waitFor()
    assert.equal(await text('Refused by the Tables fixture').count(), 0)
    assert.equal(await page.getByTestId('tables-first-time').count(), 0)
    if (query === 'recover=bin') {
      await alert.getByText('Recently deleted', { exact: true }).waitFor()
      await text('Venues').waitFor()
    }
    if (inBin) assert.equal(await page.getByRole('button', { name: 'Delete all for good' }).count(), 0)
    await alert.getByRole('button', { name: 'Retry', exact: true }).click()
    await alert.waitFor({ state: 'hidden' })
    if (inBin) {
      await text('Old leads').waitFor()
      await page.getByRole('button', { name: 'Restore', exact: true }).waitFor()
    } else {
      await text('Applicants').waitFor()
      await deleted.waitFor()
      if (query.includes('project=events')) assert.equal(await text('Suppliers').count(), 0)
      else await text('Suppliers').waitFor()
    }
    assert.deepEqual(await page.evaluate(() => window.tablesFixture.readActivity()), { list, bin, mutations: [] }, query)
    if (inBin) await checkRestoredTable(page)
  }
  await checkSetupRecovery(page, fixture)
  await checkRowRecovery(page, fixture)
  await checkHistoryRecovery(page, fixture)
  await checkImportRecovery(page, fixture)
  await checkPreviewRecovery(page, fixture)
}

/** Continue after the refused bin read. The restored table must outlive the bin screen. */
async function checkRestoredTable(page) {
  const id = '7b000000-0000-4000-8000-000000000005'
  const restored = `POST /api/v1/tables/${id}/restore`
  const activity = () => page.evaluate(() => window.tablesFixture.readActivity())
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await page.getByText('No table has been deleted in the last 30 days.', { exact: true }).waitFor()
  assert.deepEqual(await activity(), { list: 0, bin: 3, mutations: [restored] })
  await page.getByRole('button', { name: 'Back to Tables', exact: true }).click()
  const lead = page.getByText('Old leads', { exact: true })
  await lead.waitFor()
  assert.equal(await lead.count(), 1)
  assert.equal(await page.getByRole('link', { name: 'Recently deleted', exact: true }).count(), 0)
  assert.deepEqual((await activity()).mutations, [restored])
  await lead.click()
  await page.getByTestId('table-bar').getByText('640 rows', { exact: true }).waitFor()
  await page.getByText('The Copper Kettle', { exact: true }).first().waitFor()
  assert.equal(await page.locator('main').getAttribute('data-fixture-path'), `/knowledge-base/tables/${id}`)
  assert.deepEqual((await activity()).mutations, [restored, `POST /api/v1/tables/${id}/query`])
  assert.deepEqual(await page.evaluate(() => window.tablesFixture.rowActivity().rowQueries), [
    { version: '0', mode: 'records', from: 'old_leads', take: 200 },
  ])
}

async function checkPreviewRecovery(page, fixture) {
  const file = { pageId: '7f000000-0000-4000-8000-000000000004' }
  const upload = { attachmentId: '7f000000-0000-4000-8000-000000000001', firstRowIsHeadings: false }
  const sheet = { ...upload, sheet: 'Notes' }
  const retry = page.getByTestId('import-source').getByRole('alert')
    .getByRole('button', { name: 'Retry', exact: true })
  const chooseDocument = async () => {
    await page.getByRole('combobox', { name: 'Documents space', exact: true }).selectOption({ label: 'Event planning' })
    await page.getByRole('combobox', { name: 'Spreadsheet, CSV or Excel file', exact: true })
      .selectOption({ label: 'Venue list.csv' })
  }
  const check = async (requests, name) => {
    const review = page.getByTestId('import-columns')
    await review.getByText(name, { exact: true }).waitFor()
    const count = requests.at(-1).firstRowIsHeadings === false ? '4,341' : '4,340'
    await review.getByRole('button', { name: `Import ${count} rows`, exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.tablesFixture.transfer.previews()), requests)
    assert.deepEqual(await page.evaluate(() => window.tablesFixture.readActivity().mutations),
      requests.map(() => 'POST /api/v1/tables/imports/preview'))
  }
  await page.goto(`${fixture}?page=import&previewRetry=first`)
  await chooseDocument()
  await retry.waitFor()
  await chooseDocument()
  await check([file, file], 'Venue list.csv')

  for (const anotherFile of [false, true]) {
    await page.goto(`${fixture}?page=import&file=workbook&upload=1&headings=no&previewRetry=sheet`)
    await page.getByRole('button', { name: 'Notes', exact: true }).click()
    await retry.waitFor()
    if (anotherFile) {
      await chooseDocument()
      await check([upload, sheet, { ...file, firstRowIsHeadings: false }], 'Venue list.csv')
    } else {
      await retry.click()
      await check([upload, sheet, sheet], 'Venues master.xlsx')
    }
  }
}

/** A stale upload in the address must never take priority over a running or completed import. */
async function checkImportRecovery(page, fixture) {
  const progress = '/api/v1/tables/imports/7f000000-0000-4000-8000-000000000002'
  const slot = page.getByTestId('table-import-slot')
  const done = slot.getByTestId('import-done')
  const open = done.getByRole('button', { name: 'Open table', exact: true })
  const retry = slot.getByRole('alert').filter({ hasText: "That didn't work. Try again in a moment." })
    .getByRole('button', { name: 'Retry', exact: true })
  for (const [query, progressReads, detailsRead] of [
    ['recover=table', [], 2],
    ['resume=retry&upload=1', [progress, progress], 1],
    ['resume=done&upload=1&recover=table&run=skipped', [progress], 2],
  ]) {
    await page.goto(`${fixture}?page=import&into=1&${query}`)
    await retry.waitFor()
    assert.equal(await page.getByTestId('import-source').count(), 0)
    if (query.includes('run=skipped')) {
      await open.waitFor()
      await done.getByText('22 rows were skipped', { exact: true }).waitFor()
      assert.equal(await done.getByText(/rows imported/).count(), 0)
    } else {
      assert.equal(await done.count(), 0)
    }
    const before = await page.locator('main').getAttribute('data-fixture-search')
    // Target the failed read inside the scrolling import pane. Keep real
    // pointer actionability checks on desktop and use touch on the phone.
    try {
      await retry.scrollIntoViewIfNeeded()
      if (page.viewportSize()?.width === 390) await retry.tap()
      else await retry.click()
    } catch (error) {
      // The runner reports only the first line. Keep the failing case and
      // the browser's hit-test or disabled-state explanation with it.
      const reason = String(error).split('\n').find(line => /intercepts pointer|not enabled|not stable|detached/.test(line))
      throw new Error(`Retry (${query}) ${reason?.trim() ?? ''} ${error}`, { cause: error })
    }
    await retry.waitFor({ state: 'hidden' })
    if (progressReads.length) {
      const count = query.includes('run=skipped') ? '4,318' : '4,340'
      await done.getByText(`${count} rows imported into Venues.`, { exact: true }).waitFor()
      await open.waitFor()
    } else {
      await page.getByRole('heading', { name: 'Where is the list?', exact: true }).waitFor()
    }
    assert.equal(await page.locator('main').getAttribute('data-fixture-search'), before)
    assert.deepEqual(await page.evaluate(() => window.tablesFixture.transfer.progressReads()), progressReads)
    assert.deepEqual(await page.evaluate(() => window.tablesFixture.rowActivity()), { detailsRead, rowQueries: [], mutations: [] })
    assert.equal(await page.evaluate(() => window.tablesFixture.transfer.starts()), 0)
  }
}

async function checkRowRecovery(page, fixture) {
  const target = '7b000000-0000-4000-8000-000000000001'
  const row = page.getByTestId('table-row-screen')
  const query = {
    version: '0', mode: 'records', from: 'venues', take: 1,
    where: { kind: 'predicate', field: 'id', op: 'eq', value: 'r-1' },
  }
  for (const recover of ['table', 'row']) {
    await page.goto(`${fixture}?page=row&recover=${recover}`)
    if (recover === 'table') {
      const failed = page.getByTestId('table-open-failed')
      await failed.getByText("We couldn't open this table", { exact: true }).waitFor()
      await failed.getByRole('button', { name: 'Try again', exact: true }).click()
    } else {
      const alert = row.getByRole('alert')
      await alert.getByText("That didn't work. Try again in a moment.", { exact: true }).waitFor()
      await alert.getByRole('button', { name: 'Retry', exact: true }).click()
    }
    const field = row.getByTestId('row-field-town').locator('input')
    await field.waitFor()
    assert.equal(await field.inputValue(), 'Hollowmere')
    assert.equal(await page.locator('main').getAttribute('data-fixture-path'), `/knowledge-base/tables/${target}/rows/r-1`)
    const expected = recover === 'row' ? [query, query] : [query]
    assert.deepEqual(await page.evaluate(() => window.tablesFixture.rowActivity()), {
      detailsRead: recover === 'table' ? 2 : 1, rowQueries: expected,
      mutations: expected.map(() => `POST /api/v1/tables/${target}/query`),
    })
  }
}

async function checkHistoryRecovery(page, fixture) {
  await page.goto(`${fixture}?page=table&history=retry&open=More&then=History`)
  const drawer = page.getByTestId('table-history')
  const entries = drawer.getByTestId('history-entry')
  const retry = drawer.getByRole('alert').getByRole('button', { name: 'Retry', exact: true })
  await retry.click()
  await drawer.getByRole('button', { name: 'The Copper Kettle', exact: true }).waitFor()
  assert.equal(await entries.count(), 2)
  await drawer.getByRole('button', { name: 'Show earlier changes', exact: true }).click()
  await retry.waitFor()
  assert.equal(await entries.count(), 2)
  await retry.click()
  await entries.filter({ hasText: 'Miro Tannick imported 4,318 rows' }).waitFor()
  assert.equal(await entries.count(), 5)
  assert.equal(await drawer.getByRole('alert').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.tablesFixture.transfer.historyReads()),
    ['', '', '?cursor=before-59', '?cursor=before-59'])
  assert.equal(await page.evaluate(() => window.tablesFixture.transfer.restoredColumns()), 0)
}

/** Setup failed before this visit. No request exists to repeat until a person submits one. */
async function checkSetupRecovery(page, fixture) {
  await page.goto(`${fixture}?list=failed&project=public&create=refused`)
  const retry = page.getByRole('button', { name: 'Try again', exact: true })
  const form = page.getByRole('dialog', { name: 'New table', exact: true })
  const name = form.getByLabel(/^Name/)
  await retry.click()
  await form.waitFor()
  const project = form.getByRole('combobox', { name: /^Project\b/ })
  await project.waitFor()
  assert.equal(await project.evaluate(select => select.selectedOptions[0]?.textContent), 'Public sector')
  assert.equal(await page.evaluate(() => window.tablesFixture.creates()), 0)
  await name.fill('Harbour stalls')
  await form.getByRole('button', { name: 'Create table', exact: true }).click()
  await form.getByText('Your team has as many tables as it can hold. Delete one to make another.', { exact: true }).waitFor()
  assert.equal(await name.inputValue(), 'Harbour stalls')
  await form.getByRole('button', { name: 'Cancel', exact: true }).click()
  await form.waitFor({ state: 'hidden' })
  await retry.click()
  await form.waitFor()
  assert.equal(await name.inputValue(), '')
  assert.equal(await page.evaluate(() => window.tablesFixture.creates()), 1)
}
