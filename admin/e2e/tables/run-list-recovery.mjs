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
