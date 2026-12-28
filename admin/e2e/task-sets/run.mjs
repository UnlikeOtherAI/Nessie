import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkBatchAutosave } from './autosave.mjs'
import { checkAddItemRecovery } from './add-item-recovery.mjs'
import { checkCreateExit } from './create-exit.mjs'
import { watchFixtureIsolation } from '../support/fixture-isolation.mjs'

await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/task-sets')
await mkdir(screenshots, { recursive: true })
const errors = []
let page
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } })
const open = async (scenario, clock = false) => {
  if (page) await page.close()
  page = await context.newPage()
  const checkStorage = await watchFixtureIsolation(page, 'task-sets')
  if (clock) await page.clock.install()
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}/e2e/task-sets/index.html?scenario=${scenario}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.getByRole('heading', { level: 1 }).waitFor()
  await checkStorage()
  return page
}
const headerAction = async (name) => {
  const button = page.getByRole('button', { name, exact: true })
  const more = page.getByRole('button', { name: 'More page actions', exact: true })
  await button.or(more).first().waitFor()
  if (await button.isVisible()) await button.click()
  else {
    await page.getByRole('button', { name: 'More page actions', exact: true }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
}
const event = async (name) => {
  await page.evaluate((value) => window.taskSetFixture.event(value), name)
  await headerAction('Refresh')
}
const calls = () => page.evaluate(() => window.taskSetFixture.calls)
const shot = (name) => page.screenshot({ fullPage: true, path: resolve(screenshots, `${name}.png`) })
try {
  // The real create form stores drafts and submits the same shared DTO as agents.
  await open('create')
  await page.getByLabel(/^Processor model/).waitFor()
  await page.getByRole('button', { name: 'Create batch job', exact: true }).click()
  const alerts = () => page.locator('form').getByRole('alert')
  assert.deepEqual(await alerts().allTextContents(), [
    'Enter a name for the batch job.',
    'Describe what the batch job should do.',
    'Choose a processor model.',
  ])
  for (const label of [/^Name/, /^Objective/, /^Processor model/]) {
    const field = page.getByLabel(label)
    assert.equal(await field.getAttribute('aria-invalid'), 'true')
    assert.ok((await field.getAttribute('aria-describedby')).split(' ').includes(`${await field.getAttribute('id')}-error`))
  }
  assert.equal((await calls()).filter((call) => call.method === 'POST' && call.path === '/api/v1/tasks/task-sets').length, 0)
  await shot('create-required-errors')
  const createViewport = page.viewportSize()
  await page.setViewportSize({ height: 844, width: 390 })
  await shot('create-required-errors-phone')
  if (createViewport) await page.setViewportSize(createViewport)
  await page.getByLabel(/^Name/).fill('Manual company research')
  assert.equal(await page.getByLabel(/^Name/).getAttribute('aria-invalid'), null)
  assert.equal(await alerts().count(), 2)
  await page.getByLabel(/^Objective/).fill('Find the company website.')
  assert.deepEqual(await alerts().allTextContents(), ['Choose a processor model.'])
  await page.getByLabel('Shared instructions', { exact: true }).fill('Return a coherent summary and evidence URLs.')
  await page.getByLabel(/^Processor model/).selectOption('local')
  assert.equal(await alerts().count(), 0)
  const attempts = page.getByLabel('Maximum attempts per item', { exact: true })
  await attempts.fill('11')
  await page.getByRole('button', { name: 'Create batch job', exact: true }).click()
  assert.equal(await attempts.getAttribute('aria-invalid'), 'true')
  assert.deepEqual(await alerts().allTextContents(), ['Enter a whole number from 1 to 10.'])
  assert.equal((await calls()).filter((call) => call.method === 'POST' && call.path === '/api/v1/tasks/task-sets').length, 0)
  await attempts.fill('3')
  assert.equal(await alerts().count(), 0)
  assert.equal(await page.locator('option[value="setup"]').isDisabled(), true)
  await page.getByRole('link', { name: 'Set up a local processor' }).waitFor()
  // Navigating away cannot discard the unsent objective or model choice.
  await page.waitForFunction(() => Object.keys(window.localStorage).some((key) =>
    key.endsWith(':draft:task-set:new:manual:') && window.localStorage.getItem(key)?.includes('Manual company research')))
  await page.reload()
  await page.getByLabel(/^Name/).waitFor()
  assert.equal(await page.getByLabel(/^Name/).inputValue(), 'Manual company research')
  await shot('create-independent-processor')
  await page.getByRole('button', { name: 'Create batch job', exact: true }).click()
  await page.getByRole('heading', { name: 'Manual company research', exact: true }).waitFor()
  const create = (await calls()).find((call) => call.method === 'POST' && call.path === '/api/v1/tasks/task-sets')
  assert.equal(create.body.maxParallelRequests, 1)
  assert.equal(create.body.receiver, null)
  assert.equal(create.body.processor.localInferenceBindingId, '00000000-0000-4000-8000-000000000003')
  await headerAction('Add item')
  let dialog = page.getByRole('dialog', { name: 'Add item' })
  await dialog.getByLabel('Item instructions').fill('Research Acme')
  await dialog.getByLabel('Input data').fill('Acme company')
  await dialog.getByRole('button', { name: 'Add item', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await headerAction('Add item')
  dialog = page.getByRole('dialog', { name: 'Add item' })
  await dialog.getByLabel('Item instructions').fill('Combine earlier findings')
  await dialog.getByLabel('Add a prerequisite').selectOption({ label: 'Item 1: Research Acme' })
  await dialog.getByRole('button', { name: 'Add item', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const added = (await calls()).filter((call) => call.method === 'POST' && call.path.endsWith('/items'))
  assert.equal(added[1].body.items[0].dependencies.length, 1)
  for (const scalar of [false, 0]) {
    await headerAction('Add item')
    dialog = page.getByRole('dialog', { name: 'Add item' })
    await dialog.getByLabel('Item instructions').fill('Keep the scalar')
    await dialog.getByLabel('Input type').selectOption('json')
    await dialog.getByLabel('Input data').fill(JSON.stringify(scalar))
    await dialog.getByRole('button', { name: 'Add item', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: `Open item ${scalar === false ? 3 : 4}`, exact: true }).click()
    const detail = page.getByRole('dialog', { name: 'Batch job item' })
    await detail.getByText('Edit instructions, input or prerequisites', { exact: true }).click()
    assert.equal(await detail.getByLabel('Input data').inputValue(), JSON.stringify(scalar))
    await detail.getByLabel('Item instructions').fill('Only the instructions changed')
    await detail.getByLabel('Item instructions').blur()
    await page.waitForFunction(() => window.taskSetFixture.calls.some((call) =>
      call.method === 'PATCH' && call.body.prompt === 'Only the instructions changed'
        && call.path.endsWith(window.taskSetFixture.snapshot().items.at(-1).id)))
    const saved = await page.evaluate(() => window.taskSetFixture.snapshot().items.at(-1))
    assert.equal(saved.input, scalar)
    const update = (await calls()).find((call) => call.method === 'PATCH' && call.path.endsWith(saved.id))
    assert.deepEqual(update.body, { prompt: 'Only the instructions changed' })
    await detail.getByRole('button', { name: 'Close', exact: true }).click()
    await detail.waitFor({ state: 'hidden' })
  }
  await headerAction('Start processing')
  await headerAction('Pause batch job')
  await page.getByRole('button', { name: 'Resume batch job', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Pause local models', exact: true }).click()
  const resumeHost = page.getByRole('button', { name: 'Resume local models', exact: true })
  await resumeHost.waitFor()
  // How many requests the computer takes at once is folded under Advanced.
  await page.getByText('Advanced', { exact: true }).click()
  await page.getByLabel('Requests at once').selectOption('3')
  await shot('set-pause-and-shared-resource')
  await resumeHost.click()
  await page.getByRole('button', { name: 'Pause local models', exact: true }).waitFor()
  const hostPath = '/api/v1/inference/local/hosts/00000000-0000-4000-8000-000000000002'
  assert.deepEqual((await calls()).filter((call) => call.method === 'POST' && call.path.startsWith(hostPath)), [
    { method: 'POST', path: `${hostPath}/pause`, body: {} },
    { method: 'POST', path: `${hostPath}/capacity`, body: { capacity: 3 } },
    { method: 'POST', path: `${hostPath}/resume`, body: {} },
  ])
  assert.equal(await page.evaluate(() => window.taskSetFixture.snapshot().set.status), 'paused')
  await event('denied')
  await headerAction('Resume batch job')
  await page.getByText('You do not have permission to do that.', { exact: true }).waitFor()
  await shot('resume-access-denied')

  // Pinned file identity, output mapping and explicit receiver conversation.
  await open('source&files=retry')
  await page.getByText('Documents could not be loaded.').getByRole('button', { name: 'Retry' }).click()
  const inputFile = page.getByLabel('Input file', { exact: true })
  await inputFile.waitFor()
  assert.equal(await inputFile.inputValue(), '00000000-0000-4000-8000-000000000005')
  assert.equal(await inputFile.locator('option:checked').innerText(), 'companies.xlsx')
  await page.getByLabel(/^Name/).fill('Spreadsheet enrichment')
  await page.getByLabel(/^Objective/).fill('Enrich every company row.')
  await page.getByLabel(/^Processor model/).selectOption('hosted')
  await page.getByLabel('Parallel requests across batch jobs', { exact: true }).fill('3')
  assert.equal(await page.getByLabel('File format', { exact: true }).inputValue(), 'xlsx')
  await page.getByLabel('Worksheet').fill('Companies')
  await page.getByLabel('First row').fill('125')
  await page.getByLabel('Last row').fill('127')
  await page.getByLabel('Save results as').selectOption('spreadsheet')
  await page.getByLabel('Output folder space').selectOption('00000000-0000-4000-8000-000000000004')
  await page.getByLabel('Result columns').fill('Summary = summary\nWebsite = website')
  await page.getByLabel('Receiver agent', { exact: true }).selectOption('00000000-0000-4000-8000-000000000007')
  await page.getByLabel(/^Receiver conversation/).waitFor()
  assert.deepEqual(await page.getByLabel(/^Receiver conversation/).locator('option').allTextContents(),
    ['Choose a conversation', 'Research team'])
  await page.getByRole('button', { name: 'Create batch job', exact: true }).click()
  assert.deepEqual(await alerts().allTextContents(), ['Choose a conversation', 'Tell the receiver what to do with the results.'])
  await page.getByLabel(/^Receiver conversation/).selectOption('00000000-0000-4000-8000-000000000008')
  await page.getByLabel(/^Receiver instructions/).fill('Write a report from the completed spreadsheet.')
  assert.equal(await alerts().count(), 0)
  await shot('source-and-new-spreadsheet-output')
  await page.getByRole('button', { name: 'Create batch job', exact: true }).click()
  await page.getByRole('heading', { name: 'Spreadsheet enrichment', exact: true }).waitFor()
  const source = (await calls()).find((call) => call.method === 'POST' && call.path === '/api/v1/tasks/task-sets').body
  assert.equal(source.source.versionId, '00000000-0000-4000-8000-000000000006')
  assert.equal(source.maxParallelRequests, 3)
  assert.deepEqual(source.source.selection, { sheet: 'Companies', firstRow: 125, lastRow: 127 })
  assert.deepEqual(source.output.fields, { Summary: 'summary', Website: 'website' })
  assert.equal(source.receiver.channelId, '00000000-0000-4000-8000-000000000008')

  // Results remain paged. Item failures describe a remedy and stay actionable.
  await open('blocked')
  await page.getByRole('button', { name: 'Next page', exact: true }).first().click()
  await page.getByRole('button', { name: 'Open item 26', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Open item 1', exact: true }).count(), 0)
  await shot('ordered-items-page-two')
  await page.getByRole('button', { name: 'Previous page', exact: true }).first().click()
  await page.getByRole('button', { name: 'Open item 1', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Batch job item' })
  await dialog.getByText('This item does not fit the selected model’s context. Select fewer fields or choose a larger context.').waitFor()
  await shot('failed-item-remedy')
  await dialog.getByRole('button', { name: 'Skip item', exact: true }).click()
  await dialog.getByText('Skipped', { exact: true }).waitFor()
  await page.getByRole('dialog', { name: 'Batch job item' }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('dialog', { name: 'Batch job item' }).waitFor({ state: 'hidden' })
  await event('waiting')
  await page.getByText('Waiting for the selected local processor to reconnect.').waitFor()
  await event('stopping')
  await page.getByText('Waiting for the current item to stop.', { exact: false }).waitFor()
  assert.equal(await page.getByText('Edit batch job', { exact: true }).count(), 0)
  await event('uncertain')
  await page.getByText('Confirm on this computer that the previous Ollama request has stopped', { exact: false }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Pause local models', exact: true }).isDisabled(), true)
  await shot('stopping-and-uncertain-local-request')
  await event('completed')
  await page.getByRole('button', { name: 'Open item 1', exact: true }).click()
  await page.getByText('Verified company summary. Source: https://example.com').waitFor()
  assert.equal(await page.getByRole('dialog', { name: 'Batch job item' })
    .getByText('This item does not fit the selected model’s context. Select fewer fields or choose a larger context.').count(), 0)
  await shot('stored-result-no-receiver')
  await page.getByRole('dialog', { name: 'Batch job item' }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('dialog', { name: 'Batch job item' }).waitFor({ state: 'hidden' })
  await event('delivery')
  await headerAction('Retry delivery')
  assert.ok((await calls()).some((call) => call.body?.action === 'retry' && !call.body.itemId))

  await open('list')
  await page.getByRole('heading', { name: 'Batch jobs', exact: true }).waitFor()
  await shot('task-set-home')
  await page.setViewportSize({ height: 844, width: 390 })
  await shot('task-set-home-phone')
  // Follow a prerequisite back to an earlier item without losing the page underneath the dialog.
  for (const width of [390, 1280]) {
    await page.setViewportSize({ height: 844, width })
    if (width === 1280) await open('list')
    await page.getByRole('button', { name: 'Open Company enrichment', exact: true }).click()
    const item = page.getByRole('dialog', { name: 'Batch job item' })
    const closeItem = async () => {
      await item.getByRole('button', { name: 'Close', exact: true }).click()
      await item.waitFor({ state: 'hidden' })
      await page.getByRole('heading', { name: 'Company enrichment', exact: true }).waitFor()
    }
    await page.getByRole('button', { name: 'Open item 1', exact: true }).click()
    await item.getByText('Sheet Companies · row 2', { exact: true }).waitFor()
    await closeItem()
    await page.getByRole('button', { name: 'Next page', exact: true }).first().click()
    const onSecondPage = page.getByRole('button', { name: 'Open item 26', exact: true })
    await onSecondPage.click()
    await item.getByRole('link', { name: 'Open prerequisite 1' }).click()
    await item.getByText('Sheet Companies · row 2', { exact: true }).waitFor()
    await closeItem()
    await onSecondPage.waitFor()
    assert.equal(await page.getByRole('button', { name: 'Open item 1', exact: true }).count(), 0)
  }
  for (const width of [1280, 390]) {
    await checkBatchAutosave(open, width)
    await checkAddItemRecovery(open, headerAction, width)
    await checkCreateExit(open, headerAction, width)
  }
  assert.deepEqual(errors, [], errors.join('\n'))
  console.log(`Task Set UI contract proofs passed: ${screenshots}`)
} catch (error) {
  console.error(errors.join('\n'))
  console.error(admin.output())
  if (page) {
    await shot('failure')
    console.error(await page.locator('body').innerText())
  }
  throw error
} finally {
  await context.close()
  await browser.close()
  await stopProcess(admin)
}
