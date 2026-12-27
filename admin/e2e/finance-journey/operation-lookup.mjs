import assert from 'node:assert/strict'

/** Same-document navigation must replace the key, the result and its record together. */
export const walkOperationLookup = async ({ page, button, visit, shot }) => {
  const path = '/finance/live/cash/operations'
  const first = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001'
  const second = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0002'
  const missing = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0004'
  const field = page.getByRole('textbox', { name: 'Operation key' })
  const open = button('Open record')
  const recorded = page.getByText(/^Recorded on /)
  const absent = page.getByText('Operation unavailable.', { exact: true })
  const expectRecord = async (key, year) => {
    await recorded.filter({ hasText: year }).waitFor()
    assert.equal(await field.inputValue(), key)
    assert.equal(await recorded.count(), 1)
    assert.equal(await absent.count(), 0)
    await open.waitFor()
  }

  await visit(path)
  await field.waitFor()
  const start = await page.evaluate(() => performance.timeOrigin)
  await field.fill('bad-key')
  await button('Search records').click()
  const invalid = page.getByText('Enter a valid operation key.', { exact: true })
  await invalid.waitFor()
  await visit(path + '?key=' + first.toUpperCase())
  await expectRecord(first, '2025')
  assert.equal(await invalid.count(), 0)
  await visit(path + '?key=' + second)
  await expectRecord(second, '2026')
  await page.goBack()
  await expectRecord(first, '2025')
  await page.goForward()
  await expectRecord(second, '2026')
  assert.equal(await page.evaluate(() => performance.timeOrigin), start, 'The lookup reloaded the document')
  await shot('operation-second')
  await open.click()
  await page.getByRole('heading', { name: 'Office cash', exact: true }).waitFor()
  assert.equal(new URL(page.url()).hash.split('?')[0],
    '#/finance/live/cash/accounts/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0002')

  await visit(path + '?key=' + missing)
  await absent.waitFor()
  assert.equal(await open.count(), 0)
  await visit(path)
  await field.waitFor()
  await absent.waitFor({ state: 'hidden' })
  assert.equal(await field.inputValue(), '')
  assert.equal(await recorded.count(), 0)
  assert.equal(await open.count(), 0)
  await field.fill(first)
  await button('Search records').click()
  await expectRecord(first, '2025')
  await field.fill(second)
  assert.equal(await recorded.count(), 0)
  assert.equal(await open.count(), 0)
}
