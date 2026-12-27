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
  }
  await checkSetupRecovery(page, fixture)
  await checkRowRecovery(page, fixture)
  await checkHistoryRecovery(page, fixture)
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
