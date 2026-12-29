import assert from 'node:assert/strict'

export const checkDownloads = async (page, url) => {
  await page.goto(`${url}?open=1&readonly=1&download=retry`)
  await page.locator('.ic-worksheet-sheet-canvas').waitFor()
  const requests = () => page.evaluate(() => window.__spreadsheetShell.exportsRequested)
  const failed = 'Could not download this file. Try again.'
  await page.locator('[data-page-header-action="history"]').filter({ visible: true }).click()
  const layer = page.getByTestId('spreadsheet-history-layer')
  for (const number of [2, 1]) {
    const row = layer.getByTestId(`spreadsheet-version-${number}`)
    await row.getByRole('button', { name: `Download v${number} as xlsx`, exact: true }).click()
    await row.getByRole('alert').waitFor()
    assert.equal(await row.getByRole('alert').innerText(), failed)
    assert.equal(await layer.getByRole('alert').count(), 1)
  }
  assert.deepEqual(await requests(), [
    { format: 'xlsx', versionId: '00000000-0000-4000-8000-000000000102' },
    { format: 'xlsx', versionId: '00000000-0000-4000-8000-000000000101' },
  ])
  await layer.getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('[data-page-header-action="export"]').filter({ visible: true }).click()
  const panel = page.getByTestId('spreadsheet-export-dialog')
  const format = panel.getByRole('combobox', { name: 'Format', exact: true })
  const sheet = panel.getByRole('combobox', { name: 'Sheet', exact: true })
  const download = panel.getByTestId('spreadsheet-export-submit')
  await format.selectOption('csv')
  await download.click()
  await panel.getByRole('alert').waitFor()
  assert.equal(await panel.getByRole('alert').innerText(), failed)
  assert.equal(await format.inputValue(), 'csv')
  assert.equal(await sheet.inputValue(), '0')
  assert.equal(await download.isEnabled(), true)
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  assert.equal(file.suggestedFilename(), 'Q3 Forecast.csv')
  const chunks = []
  for await (const chunk of await file.createReadStream()) chunks.push(chunk)
  assert.equal(Buffer.concat(chunks).toString(), 'Owner\r\nDana\r\n')
  await panel.waitFor({ state: 'detached' })
  assert.deepEqual((await requests()).slice(2), [
    { format: 'csv', sheet: '0' },
    { format: 'csv', sheet: '0' },
  ])
}
