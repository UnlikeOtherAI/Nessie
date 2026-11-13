import assert from 'node:assert/strict'

const ID = '50000000-0000-4000-8000-000000000001'
const lastPost = (page, suffix) => page.evaluate((end) =>
  window.__research.calls.filter((call) => call.method === 'POST' && call.path.endsWith(end)).at(-1), suffix)

/** Real controls: choose, reload, planner rebase, send, release and launch. */
export const walkDissertation = async (page) => {
  const dialog = page.getByTestId('research-brief-dialog')
  const detail = dialog.getByRole('combobox', { name: 'Report detail', exact: true })
  const row = dialog.locator('[data-setting="chapterDepth"]')
  await detail.selectOption('dissertation')
  const bounds = await detail.boundingBox()
  assert.ok(bounds.height >= 44)
  assert.equal(await dialog.locator('[data-setting="depth"]').getByRole('radio').count(), 4)
  await row.getByText('Not sent yet').waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('[data-setting="chapterDepth"] select')?.value === 'dissertation')
  await page.evaluate((id) => window.__research.plannerSettings(id, { chapterDepth: 'brief' }), ID)
  await dialog.getByText('While you were editing, DeepWater changed report detail.', { exact: false }).waitFor()
  assert.equal(await detail.inputValue(), 'dissertation')
  const reply = dialog.getByRole('textbox', { name: /Reply to/ })
  await reply.fill('Please review the evidence in depth.')
  await dialog.getByRole('button', { name: 'Send', exact: true }).click()
  assert.deepEqual((await lastPost(page, '/messages')).body.settings,
    { chapterDepth: 'exhaustive', reportLength: 'dissertation' })
  assert.equal(await dialog.getByRole('button', { name: 'Start full report', exact: true }).isDisabled(), true)
  await page.evaluate((id) => window.__research.plannerAnswers(id), ID)
  await row.getByTestId('research-setting-locked').waitFor()
  await row.getByRole('button', { name: 'Let DeepWater choose: Report detail' }).click()
  await reply.fill('Choose the report detail again.')
  await dialog.getByRole('button', { name: 'Send', exact: true }).click()
  assert.deepEqual((await lastPost(page, '/messages')).body.settings, { chapterDepth: null, reportLength: null })
  await page.evaluate((id) => window.__research.plannerAnswers(id), ID)
  await row.getByText('Suggested by DeepWater', { exact: true }).waitFor()
  await detail.selectOption('dissertation')
  await detail.selectOption('detailed')
  await detail.selectOption('dissertation')
  await dialog.getByRole('button', { name: 'Start full report', exact: true }).click()
  const launch = await lastPost(page, '/start')
  assert.deepEqual(launch.body.settings, { chapterDepth: 'exhaustive', reportLength: 'dissertation' })
  assert.equal(launch.body.outputTier, undefined)
  assert.equal(await detail.count(), 0, 'launch disables editing of the agreed settings')
}
