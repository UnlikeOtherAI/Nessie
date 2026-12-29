import assert from 'node:assert/strict'

const open = 'Link progress spreadsheet'
const openProgress = async page => {
  await page.getByRole('button', { name: open, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: open, exact: true })
  await dialog.waitFor()
  return dialog
}

const copyError = page => page.getByRole('alert').filter({ hasText: 'Could not download the annotated copy.' })
const refuseCopy = async page => {
  const pattern = '**/api/v1/knowledge/pages/*/versions/*/workbook-progress/download**'
  const requests = []
  const refuse = route => {
    const url = new URL(route.request().url())
    requests.push(`${route.request().method()} ${url.pathname}${url.search}`)
    return route.fulfill({ status: 503 })
  }
  await page.route(pattern, refuse)
  try {
    await page.getByRole('button', { name: 'Download annotated copy', exact: true }).click()
    await copyError(page).waitFor()
    assert.deepEqual(requests, [
      'GET /api/v1/knowledge/pages/10000000-0000-4000-8000-000000000020'
      + '/versions/10000000-0000-4000-8000-000000000022/workbook-progress/download?draftRevision=0&sheet=outlets',
    ])
  } finally {
    await page.unroute(pattern, refuse)
  }
}

/** Switching spaces must clear the previous spreadsheet before the next list arrives. */
export async function checkWorkbookProgress(page, origin) {
  await checkRangeRecovery(page, origin)
  await checkNamedWorksheet(page, origin)
  await checkUnavailableProgress(page, origin)
  await checkProgressFailures(page, origin)
  await page.goto(`${origin}/e2e/attachment-viewer/index.html?workbook=1&scene=link-switch&hold=1`)
  await page.getByRole('link', { name: 'Open progress: Sales research progress', exact: true }).waitFor()
  await refuseCopy(page)
  const dialog = await openProgress(page)
  const link = dialog.getByRole('button', { name: open, exact: true })
  const space = dialog.getByRole('combobox', { name: 'Progress spreadsheet space', exact: true })
  const sheet = dialog.getByRole('combobox', { name: 'Progress spreadsheet', exact: true })
  const saved = '10000000-0000-4000-8000-000000000023'
  const replacement = '10000000-0000-4000-8000-000000000025'
  const writes = () => page.evaluate(() => window.workbookFixture.writes)
  await dialog.getByRole('button', { name: 'Unlink progress', exact: true }).waitFor()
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
  await page.keyboard.press('Escape')
  assert.ok(await dialog.isVisible())
  await page.evaluate(() => window.workbookFixture.release())
  const alert = dialog.getByRole('alert').filter({ hasText: 'Could not link progress.' })
  await alert.waitFor()
  assert.ok(await alert.evaluate(element => element === document.activeElement))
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
  assert.equal(await copyError(page).count(), 0, 'the new spreadsheet has its own annotated copy')
  assert.deepEqual(await writes(), [request, request])
}

async function checkProgressFailures(page, origin) {
  const base = `${origin}/e2e/attachment-viewer/index.html?workbook=1&workbookRows=1&workbookRow=3`
  const writes = () => page.evaluate(() => window.workbookFixture.writes)
  const progress = page.getByRole('link', { name: 'Open progress: Sales research progress', exact: true })
  const request = { sourceVersionId: '10000000-0000-4000-8000-000000000022', sourceDraftRevision: 0,
    expectedRevision: 1, sheet: 'outlets', progressPageId: null }
  await page.goto(`${base}&scene=unlink-error`)
  const dialog = await openProgress(page)
  const unlink = dialog.getByRole('button', { name: 'Unlink progress', exact: true })
  await unlink.click()
  await dialog.getByRole('alert').filter({ hasText: 'Could not unlink progress. Try again.' }).waitFor()
  assert.deepEqual(await writes(), [request])
  await unlink.click()
  await dialog.waitFor({ state: 'hidden' })
  await progress.waitFor({ state: 'hidden' })
  assert.deepEqual(await writes(), [request, request])

  await page.goto(`${base}&scene=link-conflict`)
  await openProgress(page)
  await unlink.click()
  const conflict = dialog.getByRole('alert').filter({ hasText: 'This file changed. Reopen it' })
  await conflict.waitFor()
  assert.ok(await conflict.evaluate(element => element === document.activeElement))
  assert.ok(await unlink.isDisabled())
  assert.ok(await dialog.getByRole('button', { name: open, exact: true }).isDisabled())
  assert.ok(await dialog.getByRole('combobox', { name: 'Progress spreadsheet space', exact: true }).isDisabled())
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await progress.waitFor()
  assert.deepEqual(await writes(), [request])
}

async function checkRangeRecovery(page, origin) {
  const base = `${origin}/e2e/attachment-viewer/index.html?workbook=1&workbookRows=1`
  const worksheet = page.getByRole('combobox', { name: 'Worksheet', exact: true })
  const retry = page.getByRole('alert').getByRole('button', { name: 'Try again', exact: true })
  const reads = () => page.evaluate(() => window.workbookFixture.ranges)

  await page.goto(`${base}&scene=error&workbookSheet=Documentation&workbookRow=3`)
  await retry.click()
  await page.getByText('CZ_3', { exact: true }).waitFor()
  assert.equal(await worksheet.inputValue(), 'Documentation')
  assert.equal(new URL(page.url()).searchParams.get('workbookRow'), '3')
  const requested = { sheet: 'Documentation', firstRow: 3, limit: 1 }
  assert.deepEqual(await reads(), [requested, requested])

  await page.goto(`${base}&scene=unavailable&workbookSheet=Missing&workbookRow=3`)
  await retry.click()
  await page.getByText('sharpgrid_id', { exact: true }).waitFor()
  assert.equal(await worksheet.inputValue(), 'outlets')
  assert.equal(new URL(page.url()).searchParams.has('workbookSheet'), false)
  assert.deepEqual(await reads(), [
    { sheet: 'Missing', firstRow: 3, limit: 1 }, { sheet: null, firstRow: 1, limit: 1 },
  ])

  // A link past the end must not report a backwards range or need a
  // Previous press for every missing row.
  await page.goto(`${base}&scene=unavailable&workbookRow=90000`)
  await page.getByText(/^0 of 73,?580$/).waitFor()
  const next = page.getByRole('button', { name: 'Next page', exact: true })
  assert.ok(await next.isDisabled())
  await page.getByRole('button', { name: 'Previous page', exact: true }).click()
  await page.getByText('CZ_73580', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('workbookRow'), '73580')
  assert.ok(await next.isDisabled())
  assert.deepEqual(await reads(), [
    { sheet: null, firstRow: 90000, limit: 1 }, { sheet: null, firstRow: 73580, limit: 1 },
  ])
  assert.deepEqual(await page.evaluate(() => window.workbookFixture.writes), [])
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
  await refuseCopy(page)
  await worksheet.selectOption('first')
  await branch.waitFor()
  assert.equal(await worksheet.inputValue(), 'first')
  assert.equal(new URL(page.url()).searchParams.get('workbookSheet'), 'first')
  assert.equal(await outlets.count(), 0)
  assert.equal(await progress.count(), 0)
  assert.equal(await copyError(page).count(), 0)
  assert.deepEqual(await page.evaluate(() => window.workbookFixture.worksheets), [null, 'first'])
  const dialog = await openProgress(page)
  assert.equal(await dialog.getByRole('button', { name: 'Unlink progress', exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.workbookFixture.writes), [])
  await worksheet.selectOption('outlets')
  await outlets.waitFor()
  await progress.waitFor()
  await copyError(page).waitFor()
  assert.ok(await page.getByRole('button', { name: 'Download annotated copy', exact: true }).isEnabled())
  assert.equal(await branch.count(), 0)
}

async function checkUnavailableProgress(page, origin) {
  await page.goto(`${origin}/e2e/attachment-viewer/index.html?workbook=1&scene=unavailable`)
  const notice = page.getByRole('alert').filter({ hasText: 'Progress is unavailable.' })
  await notice.waitFor()
  assert.equal(await page.getByRole('link', { name: /^Open progress:/ }).count(), 0)
  const dialog = await openProgress(page)
  await dialog.getByRole('button', { name: 'Unlink progress', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await notice.waitFor({ state: 'hidden' })
  await page.getByText('CZ_2', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.workbookFixture.writes), [{
    sourceVersionId: '10000000-0000-4000-8000-000000000022', sourceDraftRevision: 0,
    expectedRevision: 1, sheet: 'outlets', progressPageId: null,
  }])
  assert.equal(await page.getByRole('button', { name: 'Refresh progress', exact: true }).count(), 0)
}
