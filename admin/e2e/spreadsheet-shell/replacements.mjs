import assert from 'node:assert/strict'

export const checkReplacements = async (page, url) => {
  await page.goto(`${url}?open=1&unfiltered=1`)
  await page.locator('.ic-worksheet-sheet-canvas').waitFor()
  const actions = page.getByRole('toolbar', { name: 'Spreadsheet actions', exact: true })
  await actions.getByRole('button', { name: 'Find and replace (⌘F)', exact: true }).click()
  const panel = page.getByTestId('spreadsheet-find-popover')
  const find = panel.getByLabel('Find', { exact: true })
  const replacement = panel.getByLabel('Replace with', { exact: true })
  const all = panel.getByRole('button', { name: 'Replace all', exact: true })
  const writes = () => page.evaluate(() => window.__spreadsheetShell.replacements)
  await find.fill('North')
  await panel.getByText('Sheet1 · A2 — North', { exact: true }).waitFor()
  await replacement.fill('Northern')
  await all.click()
  await panel.getByText('Replaced 1.', { exact: true }).waitFor()
  const posted = await writes()
  assert.equal(posted.length, 1)
  assert.deepEqual(posted[0], {
    all: true, inFormulas: false, matchCase: false, query: 'North', regex: false,
    replacement: 'Northern', scope: 'sheet', sheet: 0, wholeCell: false,
  })
  await find.fill('SUM')
  assert.equal(await all.isDisabled(), true, 'a previous match must never remain actionable during search')
  await panel.getByTestId('spreadsheet-find-count').filter({ hasText: /^0$/ }).waitFor()
  assert.equal(await all.isDisabled(), true)
  await panel.getByRole('checkbox', { name: 'Also search within formulas', exact: true }).check()
  await panel.getByText('Sheet1 · B6 — =SUM(B2:B5)', { exact: true }).waitFor()
  await replacement.fill('SUM(((')
  await all.click()
  await panel.getByText('Replaced 0; 1 refused — Sheet1!B6.', { exact: true }).waitFor()
  assert.equal(await panel.getByText('Replaced 1.', { exact: true }).count(), 0)
  assert.equal(await replacement.inputValue(), 'SUM(((')
  const results = await writes()
  assert.equal(results.length, 2)
  assert.deepEqual(results[1], { ...posted[0], query: 'SUM', replacement: 'SUM(((', inFormulas: true })
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await page.locator('.ic-worksheet-sheet-canvas').waitFor()
  await checkRange(page, url)
}

async function checkRange(page, url) {
  await page.goto(`${url}?open=1&unfiltered=1`)
  await page.locator('.ic-worksheet-sheet-canvas').waitFor()
  const [start, end] = await page.evaluate(() => [2, 3].map(row => window.__spreadsheetShell.cellPoint(row, 1)))
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
  assert.deepEqual(await page.evaluate(() => window.__spreadsheetShell.selection()), [2, 1, 3, 1])
  await page.keyboard.press('Control+f')
  const panel = page.getByTestId('spreadsheet-find-popover')
  const find = panel.getByLabel('Find', { exact: true })
  const replace = panel.getByRole('button', { name: 'Replace', exact: true })
  const replacement = panel.getByLabel('Replace with', { exact: true })
  await panel.getByLabel('Search scope', { exact: true }).selectOption('range')
  await find.fill('th')
  await panel.getByText('Sheet1 · A2 — North', { exact: true }).waitFor()
  await find.press('Enter')
  await panel.getByText('Sheet1 · A3 — South', { exact: true }).waitFor()
  await panel.getByRole('status').filter({ hasText: /^2 of 2$/ }).waitFor()
  await replacement.fill('th Coast')
  // Enter on a button activates the button. Only a text field steps a match.
  await replace.press('Enter')
  await panel.getByText('Replaced 1.', { exact: true }).waitFor()
  const writes = () => page.evaluate(() => window.__spreadsheetShell.replacements)
  const single = {
    all: false, inFormulas: false, matchCase: false, query: 'th', regex: false,
    replacement: 'th Coast', scope: 'range', selection: { r0: 3, c0: 1, r1: 3, c1: 1 }, sheet: 0, wholeCell: false,
  }
  assert.deepEqual(await writes(), [single])
  await find.fill('North')
  await panel.getByText('Sheet1 · A2 — North', { exact: true }).waitFor()
  await replacement.fill('Northern')
  await panel.getByRole('button', { name: 'Replace all', exact: true }).click()
  await page.waitForFunction(() => window.__spreadsheetShell.replacements.length === 2)
  await panel.getByText('Replaced 1.', { exact: true }).waitFor()
  assert.deepEqual(await writes(), [single, {
    ...single, all: true, query: 'North', replacement: 'Northern', selection: { r0: 2, c0: 1, r1: 3, c1: 1 },
  }])
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
}
