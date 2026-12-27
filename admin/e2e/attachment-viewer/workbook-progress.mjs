import assert from 'node:assert/strict'

/** Switching spaces must clear the previous spreadsheet before the next list arrives. */
export async function checkWorkbookProgress(page, origin) {
  await checkNamedWorksheet(page, origin)
  await page.goto(`${origin}/e2e/attachment-viewer/index.html?workbook=1&scene=link-switch&hold=1`)
  const open = 'Link progress spreadsheet'
  const dialog = page.getByRole('dialog', { name: open, exact: true })
  const link = dialog.getByRole('button', { name: open, exact: true })
  const space = dialog.getByRole('combobox', { name: 'Progress spreadsheet space', exact: true })
  const sheet = dialog.getByRole('combobox', { name: 'Progress spreadsheet', exact: true })
  const saved = '10000000-0000-4000-8000-000000000023'
  const replacement = '10000000-0000-4000-8000-000000000025'
  const writes = () => page.evaluate(() => window.workbookFixture.writes)
  await page.getByRole('link', { name: 'Open progress: Sales research progress', exact: true }).waitFor()
  await page.getByRole('button', { name: open, exact: true }).click()
  await sheet.locator(`option[value="${saved}"]`).waitFor({ state: 'attached' })
  assert.equal(await sheet.inputValue(), saved)
  assert.ok(await link.isEnabled())
  await space.selectOption({ label: 'Operations' })
  assert.ok(await link.isDisabled())
  await sheet.locator(`option[value="${replacement}"]`).waitFor({ state: 'attached' })
  assert.equal(await sheet.inputValue(), '')
  assert.equal(await sheet.locator(`option[value="${saved}"]`).count(), 0)
  assert.deepEqual(await writes(), [])
  await sheet.selectOption({ label: 'Operations research progress' })
  await link.click()
  await page.waitForFunction(() => window.workbookFixture.writes.length === 1)
  assert.ok(await space.isDisabled() && await sheet.isDisabled())
  await page.evaluate(() => window.workbookFixture.release())
  const alert = dialog.getByRole('alert').filter({ hasText: 'Could not link progress.' })
  await alert.waitFor()
  assert.equal(await sheet.inputValue(), replacement)
  const request = { sourceVersionId: '10000000-0000-4000-8000-000000000022', sourceDraftRevision: 0,
    expectedRevision: 1, sheet: 'outlets', progressPageId: replacement }
  assert.deepEqual(await writes(), [request])
  await space.selectOption('')
  assert.equal(await sheet.count(), 0)
  assert.ok(await link.isDisabled())
  assert.equal(await alert.count(), 0)
  await space.selectOption({ label: 'Operations' })
  assert.equal(await sheet.inputValue(), '')
  await sheet.selectOption({ label: 'Operations research progress' })
  await link.click()
  await dialog.waitFor({ state: 'hidden' })
  const result = page.getByRole('link', { name: 'Open progress: Operations research progress', exact: true })
  assert.equal(await result.getAttribute('href'),
    `/knowledge-base/spaces/10000000-0000-4000-8000-000000000024/items/${replacement}`)
  assert.deepEqual(await writes(), [request, request])
}

async function checkNamedWorksheet(page, origin) {
  await page.goto(`${origin}/e2e/attachment-viewer/index.html?workbook=1&scene=named-first`)
  const worksheet = page.getByRole('combobox', { name: 'Worksheet', exact: true })
  const progress = page.getByRole('link', { name: 'Open progress: Sales research progress', exact: true })
  const outlets = page.getByText('CZ_2', { exact: true })
  const branch = page.getByText('Branch 2', { exact: true })
  await outlets.waitFor()
  await progress.waitFor()
  assert.equal(await worksheet.inputValue(), 'outlets')
  await worksheet.selectOption('first')
  await branch.waitFor()
  assert.equal(await worksheet.inputValue(), 'first')
  assert.equal(new URL(page.url()).searchParams.get('workbookSheet'), 'first')
  assert.equal(await outlets.count(), 0)
  assert.equal(await progress.count(), 0)
  assert.deepEqual(await page.evaluate(() => window.workbookFixture.worksheets), [null, 'first'])
  await worksheet.selectOption('outlets')
  await outlets.waitFor()
  await progress.waitFor()
  assert.equal(await branch.count(), 0)
}
