import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

/** Actual IronCalc + journal bridge, exercised through the SDK's native-absent capability index. */
export const verifyWorkbookFlow = async ({ browser, directory, width, origin }) => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
  await context.route('**/e2e/site-agent-pilot/workbook.html', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy':
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
      + "connect-src 'self'; img-src 'self' data:; font-src 'self'; worker-src 'self' blob:" } })
  })
  const page = await context.newPage()
  const errors = []
  const requests = []
  const safeMessage = (value) => String(value).replace(/data:[^\s"'<>]+/g, '[data URL]').slice(0, 1200)
  const assetPath = (value) => {
    const url = new URL(value)
    return url.origin === origin ? url.pathname : `${url.protocol}[external resource]`
  }
  const record = (list, value) => { if (list.length < 20) list.push(value) }
  page.on('pageerror', (error) => record(errors, safeMessage(error.stack ?? error.message)))
  page.on('console', (message) => { if (message.type() === 'error') record(errors, safeMessage(message.text())) })
  page.on('requestfailed', (request) => record(requests, {
    path: assetPath(request.url()), type: request.resourceType(), error: safeMessage(request.failure()?.errorText),
  }))
  page.on('response', (response) => {
    if (response.status() >= 400) record(requests, { path: assetPath(response.url()), status: response.status() })
  })
  const snapshot = () => page.evaluate(() => window.__workbookSiteAgentFixture.inspect())
  const execute = (inventory, name, args) => {
    const tool = inventory.value.capabilities.find((item) => item.name === name)
    assert.ok(tool, `Missing workbook capability ${name}`)
    return page.evaluate((input) => window.__workbookSiteAgentFixture.execute(input), {
      ref: tool.ref, capabilityFingerprint: inventory.value.capabilityFingerprint, arguments: args,
    })
  }
  const observe = async (args = {}) => {
    const inventory = await snapshot()
    assert.equal(inventory.status, 'observed', JSON.stringify(inventory))
    const result = await execute(inventory, 'workbook_inspect', args)
    assert.equal(result.status, 'dispatched', JSON.stringify(result))
    assert.ok(result.value.observation, JSON.stringify(result))
    return result.value
  }
  const action = async (name, args) => execute(await snapshot(), name, args)
  const screenshot = (name) => page.screenshot({ path: resolve(directory, `workbook-${name}-${width}.png`),
    animations: 'disabled' })
  try {
    const response = await page.goto(`${origin}/e2e/site-agent-pilot/workbook.html`)
    assert.equal(response?.status(), 200)
    await page.locator('.ic-worksheet-sheet-canvas').waitFor()
    await page.waitForFunction(async () => {
      const result = await window.__workbookSiteAgentFixture.inspect()
      return result.status === 'observed' && result.value.capabilities?.length === 4
    })
    assert.equal(await page.evaluate(() => 'modelContext' in document), false)
    let observed = await observe()
    assert.ok(observed.cells.some((cell) => cell.cell === 'A1' && cell.value === 'Region'))
    const formula = page.locator('.ic-formula-bar-editor-wrapper textarea')
    await formula.waitFor()
    await formula.click()
    await formula.fill('Unfinished formula edit')
    let result = await action('workbook_inspect', {})
    assert.equal(result.value.reason, 'workbook_edit_in_progress')
    assert.equal(await formula.inputValue(), 'Unfinished formula edit')
    await page.keyboard.press('Escape')
    observed = await observe()
    assert.equal(await page.evaluate(() => window.__workbookSiteAgentFixture.read(1, 1)), 'Region')
    const serialized = JSON.stringify(observed)
    for (const marker of ['HIDDEN_ROW_SENTINEL', 'HIDDEN_COLUMN_SENTINEL', 'HIDDEN_SHEET_SENTINEL', 'OFFSCREEN_SENTINEL']) {
      assert.equal(serialized.includes(marker), false)
    }
    await screenshot('visible')
    result = await action('workbook_write', { observation: observed.observation, range: 'B2', values: [['321']] })
    assert.equal(result.status, 'dispatched')
    assert.equal(result.value.status, 'applied_locally', JSON.stringify(result))
    assert.equal(result.value.persisted, false)
    assert.equal(await page.evaluate(() => window.__workbookSiteAgentFixture.read(2, 2)), '321')
    assert.equal(await page.evaluate(() => window.__workbookSiteAgentFixture.flushes().flat()
      .some((intent) => intent.kind === 'setUserInput' && intent.value === '321')), true)
    observed = await observe()
    result = await action('workbook_format', { observation: observed.observation, range: 'B2',
      style: { bold: true, background: '#dddddd', fontSize: 18 } })
    assert.equal(result.value.status, 'applied_locally', JSON.stringify(result))
    const style = await page.evaluate(() => window.__workbookSiteAgentFixture.style(2, 2))
    assert.equal(style.font.b, true)
    assert.equal(style.font.sz, 18)
    await screenshot('edited')
    observed = await observe()
    result = await action('workbook_select', { observation: observed.observation, range: 'Z100' })
    assert.equal(result.value.status, 'selected')
    assert.equal(JSON.stringify(result).includes('OFFSCREEN_SENTINEL'), false)
    observed = await observe()
    assert.ok(observed.cells.some((cell) => cell.cell === 'Z100' && cell.value === 'OFFSCREEN_SENTINEL'))
    result = await action('workbook_select', { observation: observed.observation, sheet: 1 })
    assert.equal(result.value.status, 'selected')
    assert.equal(await page.evaluate(() => window.__workbookSiteAgentFixture.selection().sheet), 1)
    const primes = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97]
    observed = await observe({ range: 'A1:A25' })
    result = await action('workbook_write', { observation: observed.observation, range: 'A1:A25',
      values: primes.map(value => [String(value)]) })
    assert.equal(result.value.status, 'applied_locally', JSON.stringify(result))
    assert.deepEqual(await page.evaluate(() => Array.from({ length: 25 }, (_, index) =>
      Number(window.__workbookSiteAgentFixture.read(index + 1, 1, 1)))), primes)
    await screenshot('primes-1-to-100')
    observed = await observe()
    result = await action('workbook_select', { observation: observed.observation, sheet: 2 })
    assert.equal(result.value.reason, 'workbook_sheet_not_visible')
    result = await action('workbook_select', { observation: observed.observation, sheet: 0, range: 'A1' })
    assert.equal(result.value.status, 'selected')
    observed = await observe()
    result = await action('workbook_write', { observation: observed.observation, range: 'Z100', values: [['No']] })
    assert.equal(result.value.reason, 'workbook_cell_not_observed')
    const box = await page.locator('.ic-worksheet-cell-outline').boundingBox()
    assert.ok(box)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.keyboard.type('Unfinished user edit')
    await page.locator('.ic-worksheet-editor-wrapper textarea').waitFor()
    result = await action('workbook_write', { observation: observed.observation, range: 'A1', values: [['No']] })
    assert.equal(result.value.reason, 'workbook_edit_in_progress')
    assert.equal(await page.locator('.ic-worksheet-editor-wrapper textarea').inputValue(), 'Unfinished user edit')
    await screenshot('pending-edit')
    await page.keyboard.press('Escape')
    await page.locator('.ic-worksheet-editor-wrapper textarea').waitFor({ state: 'hidden' })
    const stale = await snapshot()
    observed = await observe()
    await page.getByRole('button', { name: 'Open dialog', exact: true }).click()
    const covered = await snapshot()
    assert.equal(covered.value.capabilities.length, 0)
    result = await execute(stale, 'workbook_write', { observation: observed.observation, range: 'A1', values: [['No']] })
    assert.notEqual(result.status, 'dispatched')
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click()
    await page.getByRole('button', { name: 'Make read only', exact: true }).click()
    await page.waitForFunction(async () =>
      (await window.__workbookSiteAgentFixture.inspect()).value.capabilities.length === 2)
    assert.deepEqual((await snapshot()).value.capabilities.map((capability) => capability.name).sort(),
      ['workbook_inspect', 'workbook_select'])
    await screenshot('readonly')
    const old = await snapshot()
    await page.getByRole('button', { name: 'Another document', exact: true }).click()
    await page.getByRole('heading', { name: 'Workbook practice 2', exact: true }).waitFor()
    await page.locator('.ic-worksheet-sheet-canvas').waitFor()
    result = await execute(old, 'workbook_inspect', {})
    assert.notEqual(result.status, 'dispatched')
    observed = await observe()
    assert.ok(observed.cells.some((cell) => cell.cell === 'A1' && cell.value === 'Region'))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
  } catch (error) {
    await screenshot('failure').catch(() => undefined)
    const document = await page.evaluate(() => ({ readyState: window.document.readyState,
      rootChildren: window.document.getElementById('root')?.childElementCount ?? 0,
      driverReady: '__workbookSiteAgentFixture' in window,
      canvases: window.document.querySelectorAll('.ic-worksheet-sheet-canvas').length,
    })).catch(() => ({ unavailable: true }))
    const diagnostics = { width, failure: safeMessage(error.message), document, errors, requests }
    await writeFile(resolve(directory, `workbook-diagnostics-${width}.json`), JSON.stringify(diagnostics, null, 2))
      .catch(() => undefined)
    console.error(`Workbook fixture failed: ${JSON.stringify(diagnostics)}`)
    throw error
  } finally { await context.close() }
}
