import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkRepeatedStep } from './repeated-steps.mjs'
import { checkTodoRun } from './run-channels.mjs'
import { checkProposalReview } from './proposal-review.mjs'

const output = process.env.PERSONAL_TODOS_EVIDENCE
  ?? '/Volumes/External/Projects/nessie-evidence/todos-table'
const agentId = '22222222-2222-4222-8222-222222222222'
const snapshotTodoId = '88888888-8888-4888-8888-888888888888'
const longTemplateName = 'A long reusable rehearsal template name that needs room beside its pill'
const snapshotTodoTitle = 'Agent completed rehearsal with a deliberately long title that must remain actionable'
const longInstructions = 'Read the source notes, write a concise rehearsal brief, and preserve the final decisions for the team.'
const locales = ['en-US', 'en-GB', 'cs', 'de', 'es', 'fr', 'it']
const viewports = [
  { height: 568, name: 'iphone-320', width: 320 },
  { height: 844, name: 'iphone-390', width: 390 },
  { height: 932, name: 'iphone-430', width: 430 },
  { height: 900, name: 'desktop-1280', width: 1280 },
]
const readLocale = async (locale, namespace) => JSON.parse(await readFile(
  resolve(REPO_ROOT, 'admin/src/i18n/locales', locale, `${namespace}.json`), 'utf8',
))
const at = (value, path) => path.split('.').reduce((result, key) => result?.[key], value)
const text = (catalog, key, replacements = {}) => {
  const value = at(catalog, key)
  assert.equal(typeof value, 'string', `missing translation ${key}`)
  return Object.entries(replacements).reduce((result, [name, replacement]) =>
    result.replaceAll(`{{${name}}}`, String(replacement)), value)
}
const listUrl = (persona = 'personal-assistant') =>
  `${ADMIN_URL}/admin/agents/${agentId}?tab=todos&persona=${persona}`
const waitForTable = (page, catalog) => page.getByRole('table', {
  name: text(catalog, 'todos.table.label'),
}).waitFor()
const checkNoHorizontalOverflow = async (page) => {
  const widths = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }))
  assert.ok(widths.document <= widths.viewport,
    `document overflowed horizontally: ${widths.document}px > ${widths.viewport}px`)
}
const pageSnapshot = (page) => page.evaluate(() => window.__todoFixture.snapshot())
const privateFixtureEvidence = 'simulated localStorage-backed client fixture; no live API or database writes'
const before = process.argv.includes('--before')
let fixtureHtml
const installFixtureDocumentRoute = async (page) => {
  if (!fixtureHtml) {
    const fixtureResponse = await fetch(`${ADMIN_URL}/e2e/personal-todos/index.html`)
    if (!fixtureResponse.ok) throw new Error(`Todo fixture HTML failed: HTTP ${fixtureResponse.status}`)
    fixtureHtml = await fixtureResponse.text()
    assert.ok(fixtureHtml.includes('/@vite/client'), 'fixture page is served through Vite transform')
  }
  return page.route('**/admin/agents/**', async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue()
    return route.fulfill({ body: fixtureHtml, contentType: 'text/html; charset=utf-8', status: 200 })
  })
}

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })

  // Every supported locale gets a basic rendered-label check against its
  // source catalog. English runs the full responsive interaction suite below.
  for (const locale of locales) {
    const agents = await readLocale(locale, 'agents')
    const agentPage = await readLocale(locale, 'agentPage')
    const common = await readLocale(locale, 'common')
    const page = await browser.newPage({ viewport: { width: 320, height: 568 } })
    await installFixtureDocumentRoute(page)
    await page.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
    await page.goto(listUrl())
    await page.getByTestId('agent-tab-todos').waitFor()
    await waitForTable(page, agents)
    await page.getByText(text(agentPage, 'tabs.todos'), { exact: true }).first().waitFor()
    await page.getByRole('button', { name: text(agents, 'todos.table.newItem') }).waitFor()
    await page.getByText(text(agents, 'todos.table.templatePill'), { exact: true }).first().waitFor()
    await page.getByText(text(common, 'pagination.pageOf', { page: 1, total: 5 }), { exact: true }).waitFor()
    assert.equal(await page.getByRole('table', { name: text(agents, 'todos.table.label') }).count(), 1)
    await checkNoHorizontalOverflow(page)
    await page.getByTestId('agent-todo-create').click()
    const dialog = page.getByRole('dialog', { name: text(agents, 'todos.editor.todoDialogTitle') })
    await dialog.waitFor()
    await page.getByRole('switch', { name: text(agents, 'todos.editor.saveAsTemplate') }).waitFor()
    await dialog.getByRole('button', { name: text(agents, 'todos.editor.createTodo') }).waitFor()
    await checkNoHorizontalOverflow(page)
    await dialog.getByRole('button', { name: text(agents, 'todos.editor.cancel') }).click()
    await page.close()
  }

  for (const viewport of viewports) {
    const agents = await readLocale('en-US', 'agents')
    const common = await readLocale('en-US', 'common')
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } })
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await installFixtureDocumentRoute(page)
    await page.addInitScript((language) => localStorage.setItem('nessie.language', language), 'en-US')
    await page.goto(listUrl())
    await page.getByTestId('agent-tab-todos').waitFor()
    await waitForTable(page, agents)
    await page.screenshot({ path: resolve(output, `${viewport.name}-list-initial.png`), fullPage: true })
    assert.ok(await page.getByTestId('agent-todos-tab').isVisible(),
      'the owning Agent detail page exposes the To-dos surface')

    const table = page.getByRole('table', { name: text(agents, 'todos.table.label') })
    assert.equal(await page.getByRole('table').count(), 1, 'the combined view has one table')
    const templateRow = page.getByRole('row').filter({ hasText: longTemplateName })
    await templateRow.waitFor()
    await templateRow.getByText(text(agents, 'todos.table.templatePill'), { exact: true }).waitFor()
    await templateRow.getByText(text(agents, 'todos.visibility.private'), { exact: true }).waitFor()
    assert.ok((await templateRow.innerText()).toLowerCase().includes(text(agents, 'todos.templateStatus.active').toLowerCase()),
      `template status stays visible in the responsive row summary: ${await templateRow.innerText()}`)
    const disclosure = templateRow.getByRole('button')
    assert.equal(await disclosure.count(), 1, 'each row has one disclosure action')
    assert.ok((await disclosure.getAttribute('aria-label'))?.includes(longTemplateName), 'the chevron names its row')
    assert.equal(await page.getByText('Other user private template must stay hidden', { exact: true }).count(), 0,
      'the fixture enforces the personal assistant owner filter')
    const completedRow = page.getByRole('row').filter({ hasText: snapshotTodoTitle })
    await completedRow.getByText(text(agents, 'todos.visibility.private'), { exact: true }).waitFor()
    assert.ok((await completedRow.innerText()).toLowerCase().includes(text(agents, 'todos.status.completed').toLowerCase()),
      'completed status stays visible in the responsive row summary')
    assert.ok((await completedRow.innerText()).includes(text(agents, 'todos.table.progressValue', { done: 1, total: 1 })),
      'step progress stays visible in the responsive row summary')
    assert.ok(await page.getByLabel(text(common, 'pagination.itemsPerPage')).isVisible(), 'the shared pager is present on every width')
    await page.getByText(text(common, 'pagination.pageOf', { page: 1, total: 5 }), { exact: true }).waitFor()
    await checkNoHorizontalOverflow(page)
    await page.screenshot({ path: resolve(output, `${viewport.name}-list.png`), fullPage: true })

    const pager = page.getByLabel(text(common, 'pagination.itemsPerPage'))
    for (const [size, pages] of [[10, 12], [25, 5], [50, 3], [100, 2]]) {
      await pager.selectOption(String(size))
      await page.getByText(text(common, 'pagination.pageOf', { page: 1, total: pages }), { exact: true }).waitFor()
      const expectedEnd = Math.min(size, 114)
      await page.getByText(`1–${expectedEnd} of 114`, { exact: true }).waitFor()
      await page.getByRole('button', { name: text(common, 'pagination.nextPage') }).click()
      await page.getByText(text(common, 'pagination.pageOf', { page: 2, total: pages }), { exact: true }).waitFor()
      await page.getByText(`${size + 1}–${Math.min(size * 2, 114)} of 114`, { exact: true }).waitFor()
      await page.getByRole('button', { name: text(common, 'pagination.previousPage') }).click()
      await page.getByText(text(common, 'pagination.pageOf', { page: 1, total: pages }), { exact: true }).waitFor()
    }

    // The shared modal is deliberately taller than a phone viewport so this
    // checks its own scroll owner and the reachability of the bottom actions.
    await page.getByTestId('agent-todo-create').click()
    let dialog = page.getByRole('dialog', { name: text(agents, 'todos.editor.todoDialogTitle') })
    await dialog.waitFor()
    const templateSwitch = page.getByRole('switch', { name: text(agents, 'todos.editor.saveAsTemplate') })
    assert.equal(await templateSwitch.getAttribute('aria-checked'), 'false', 'standalone to-do is the default')
    const addStep = page.getByRole('button', { name: text(agents, 'todos.editor.addStep') })
    const createTodoButton = dialog.getByRole('button', { name: text(agents, 'todos.editor.createTodo') })
    const todosBeforeInvalidSubmit = (await pageSnapshot(page)).todos.length
    await createTodoButton.click()
    const titleField = dialog.locator('input, textarea').first()
    if (!before) {
      assert.equal(await titleField.getAttribute('aria-invalid'), 'true')
      const errorId = await titleField.getAttribute('aria-describedby')
      assert.ok(errorId, 'the required title error is associated with the field')
      assert.equal(await dialog.locator(`#${errorId}`).getAttribute('role'), 'alert')
      assert.equal(await dialog.locator('[aria-invalid="true"]').count(), 3,
        'blank name and both required step fields are marked on submit')
      await dialog.getByText(text(common, 'required'), { exact: true }).first().waitFor()
    }
    await dialog.waitFor()
    assert.equal((await pageSnapshot(page)).todos.length, todosBeforeInvalidSubmit,
      'an invalid to-do submit does not write a record')
    await page.screenshot({ path: resolve(output, `${viewport.name}-dialog-required-error.png`) })
    if (process.argv.includes('--validation-only')) {
      await page.close()
      continue
    }
    for (let index = 0; index < 8; index += 1) await addStep.click()
    const scrollMetrics = await dialog.evaluate((element) => ({
      client: element.clientHeight,
      scroll: element.scrollHeight,
    }))
    assert.ok(scrollMetrics.scroll > scrollMetrics.client, 'long editor scrolls inside its dialog')
    await createTodoButton.scrollIntoViewIfNeeded()
    const actionBox = await createTodoButton.boundingBox()
    assert.ok(actionBox && actionBox.y >= 0 && actionBox.y + actionBox.height <= viewport.height,
      'Save remains reachable inside the phone viewport')
    await checkNoHorizontalOverflow(page)
    await page.screenshot({ path: resolve(output, `${viewport.name}-dialog.png`) })
    await dialog.getByRole('button', { name: text(agents, 'todos.editor.cancel') }).click()
    await table.waitFor()

    const sourceRow = page.getByRole('row').filter({ hasText: snapshotTodoTitle })
    await sourceRow.getByRole('button').click()
    await page.getByTestId('agent-todo-detail').waitFor()
    assert.ok((await page.locator('body').innerText()).includes(longInstructions),
      'long instructions are visible as content on the detail page')
    const instruction = page.getByText(longInstructions, { exact: false }).last()
    assert.notEqual(await instruction.evaluate((element) => getComputedStyle(element).textOverflow), 'ellipsis',
      'phone instructions are not available only through a hover title')
    const detailCard = page.getByTestId('agent-todo-detail')
    assert.ok(await instruction.evaluate((element) => element.scrollWidth <= element.clientWidth),
      'to-do step instructions wrap without clipping inside the detail card')
    assert.equal(await detailCard.getByLabel(text(agents, 'todos.instances.channelForRun')).count(), 0)
    assert.equal(await detailCard.getByRole('button', { name: text(agents, 'todos.instances.runNow') }).count(), 0)
    assert.ok(await page.getByRole('button', { name: text(agents, 'todos.detail.makeTemplate') }).isVisible(),
      'Make template is a visible detail action')
    await checkNoHorizontalOverflow(page)
    await page.screenshot({ path: resolve(output, `${viewport.name}-detail.png`), fullPage: true })

    await page.getByRole('button', { name: text(agents, 'todos.detail.makeTemplate') }).click()
    const makeTemplateDialog = page.getByRole('dialog', { name: text(agents, 'todos.editor.templateDialogTitle') })
    await makeTemplateDialog.waitFor()
    assert.equal(await makeTemplateDialog.getByRole('textbox').nth(0).inputValue(), snapshotTodoTitle)
    assert.equal(await makeTemplateDialog.getByRole('textbox').nth(3).inputValue(), longInstructions)
    const makeTemplateSave = makeTemplateDialog.getByRole('button', { name: text(agents, 'todos.editor.saveTemplate') })
    await makeTemplateSave.scrollIntoViewIfNeeded()
    const makeTemplateSaveBox = await makeTemplateSave.boundingBox()
    assert.ok(makeTemplateSaveBox && makeTemplateSaveBox.y + makeTemplateSaveBox.height <= viewport.height,
      'Make template Save stays reachable in the phone viewport')
    await page.screenshot({ path: resolve(output, `${viewport.name}-make-template-dialog.png`) })
    await makeTemplateDialog.getByRole('button', { name: text(agents, 'todos.editor.cancel') }).click()

    await page.reload()
    await page.getByTestId('agent-todo-detail').waitFor()
    await page.getByRole('button', { name: text(agents, 'todos.detail.back') }).click()
    await page.waitForURL((url) => url.pathname === `/admin/agents/${agentId}` && url.searchParams.get('tab') === 'todos')
    assert.equal(new URL(page.url()).searchParams.get('limit'), '100', 'cold detail Back restores the page size')
    await waitForTable(page, agents)
    await checkNoHorizontalOverflow(page)
    assert.deepEqual(errors, [], `page errors at ${viewport.name}`)

    const templateDetailRow = page.getByRole('row').filter({ hasText: longTemplateName })
    await templateDetailRow.getByRole('button').click()
    await page.getByTestId('agent-todo-template-detail').waitFor()
    await page.screenshot({ path: resolve(output, `${viewport.name}-template-detail.png`), fullPage: true })
    const templateHeading = page.getByTestId('agent-todo-template-detail').getByRole('heading').first()
    assert.ok(await templateHeading.isVisible())
    assert.notEqual(await templateHeading.evaluate((element) => getComputedStyle(element).textOverflow), 'ellipsis',
      'long template names remain readable in the detail card')
    assert.ok((await page.getByTestId('agent-todo-template-detail').innerText()).includes(longInstructions),
      'template instructions remain readable on detail')
    const templateInstructions = page.getByTestId('agent-todo-template-detail').getByText(longInstructions, { exact: false }).last()
    assert.ok(await templateInstructions.evaluate((element) => element.scrollWidth <= element.clientWidth),
      'template step instructions wrap inside the phone detail card')
    await checkNoHorizontalOverflow(page)
    await page.reload()
    await page.getByTestId('agent-todo-template-detail').waitFor()
    await page.getByRole('button', { name: text(agents, 'todos.detail.back') }).click()
    await page.waitForURL((url) => url.pathname === `/admin/agents/${agentId}` && url.searchParams.get('tab') === 'todos')
    assert.equal(new URL(page.url()).searchParams.get('limit'), '100', 'template detail Back restores the page size')
    await waitForTable(page, agents)
    await checkTodoRun(page, `${ADMIN_URL}/admin/agents/${agentId}`, key => text(agents, `todos.instances.${key}`),
      text(common, 'retry'), checkNoHorizontalOverflow)
    await checkProposalReview(page, ADMIN_URL, agentId, key => text(agents, `todos.templates.${key}`))
    assert.deepEqual(errors, [], `to-do run page errors at ${viewport.name}`)
    await page.close()
  }

  if (process.argv.includes('--validation-only')) {
    console.log(`Todo validation browser checks passed; screenshots: ${output}`)
  } else {
  // Organization admins retain the existing template scheduling controls.
  // Use a long channel label so the inline phone form proves the select fits.
  const scheduleAgents = await readLocale('en-US', 'agents')
  const adminPage = await browser.newPage({ viewport: { width: 320, height: 568 } })
  await installFixtureDocumentRoute(adminPage)
  await adminPage.addInitScript((language) => localStorage.setItem('nessie.language', language), 'en-US')
  const detailErrors = []
  adminPage.on('pageerror', error => detailErrors.push(error.stack ?? String(error)))
  await adminPage.goto(`${ADMIN_URL}/e2e/personal-todos/index.html?persona=admin`)
  await adminPage.getByRole('row').filter({ hasText: 'Agent Designer' }).click()
  await adminPage.getByTestId('agent-tab-about').waitFor()
  await adminPage.waitForFunction(() => ['/run-failures', '/store', '/setup'].every(suffix =>
    window.__todoFixture.requests.some(request => request.endsWith(suffix))))
  const agentPage = await readLocale('en-US', 'agentPage')
  await adminPage.getByRole('tab', { name: text(agentPage, 'tabs.todos'), exact: true }).click()
  await waitForTable(adminPage, scheduleAgents)
  await adminPage.getByRole('row').filter({ hasText: longTemplateName }).getByRole('button').click()
  await adminPage.getByTestId('agent-todo-template-detail').waitFor()
  await adminPage.getByRole('button', { name: text(scheduleAgents, 'todos.repeatSchedule') }).click()
  const scheduleChannel = adminPage.getByLabel(text(scheduleAgents, 'todos.scheduleChannel'))
  await scheduleChannel.waitFor()
  assert.equal(await scheduleChannel.locator('option').count(), 1, 'the bound long-name channel is available to schedule against')
  const scheduleSection = adminPage.getByTestId('agent-todo-template-detail')
  const scheduleBounds = await scheduleSection.boundingBox()
  const channelBounds = await scheduleChannel.boundingBox()
  await adminPage.screenshot({ path: resolve(output, 'iphone-320-template-schedule.png'), fullPage: true })
  assert.ok(scheduleBounds && channelBounds
    && channelBounds.x + channelBounds.width <= scheduleBounds.x + scheduleBounds.width,
    'the scheduling channel control stays inside the detail on a phone')
  await checkNoHorizontalOverflow(adminPage)
  const hours = adminPage.getByLabel(text(scheduleAgents, 'todos.scheduleEveryHours'))
  const submit = adminPage.getByRole('button', { name: text(scheduleAgents, 'todos.createSchedule') })
  for (const invalid of ['', '0', '0.001', '100000']) {
    await hours.fill(invalid)
    await submit.click()
    await scheduleSection.getByText(text(scheduleAgents, 'todos.scheduleHoursError')).waitFor()
    assert.equal(await hours.getAttribute('aria-invalid'), 'true')
  }
  assert.equal(await adminPage.evaluate(() => window.__todoFixture.schedules.length), 0)
  await hours.fill('1.5')
  assert.equal(await hours.getAttribute('aria-invalid'), null)
  const visibleChannel = await scheduleChannel.inputValue()
  await submit.click()
  await scheduleSection.locator('a[href*="/admin/automations/triggers/"]').waitFor()
  const schedules = await adminPage.evaluate(() => window.__todoFixture.schedules)
  assert.equal(schedules.length, 1)
  assert.equal(schedules[0].targetChannelId, visibleChannel)
  assert.equal(schedules[0].config.interval_minutes, 90)
  // A failed lookup has its own recovery. It cannot be treated as an empty schedule list.
  const retryUrl = new URL(adminPage.url())
  retryUrl.searchParams.set('persona', 'admin')
  retryUrl.searchParams.set('schedule', 'retry')
  await adminPage.goto(retryUrl.href)
  const retry = scheduleSection.getByRole('button', { name: text(await readLocale('en-US', 'common'), 'retry') })
  await retry.waitFor()
  const repeat = scheduleSection.getByRole('button', { name: text(scheduleAgents, 'todos.repeatSchedule') })
  assert.equal(await repeat.count(), 0)
  await retry.click()
  await repeat.waitFor()
  assert.deepEqual(detailErrors, [])
  await adminPage.close()

  // Complete the persistence and snapshot-copy flow in a browser context whose
  // localStorage survives reload, then inspect the fixture records directly.
  const agents = await readLocale('en-US', 'agents')
  const common = await readLocale('en-US', 'common')
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.clock.install()
  await installFixtureDocumentRoute(page)
  await page.addInitScript((language) => localStorage.setItem('nessie.language', language), 'en-US')
  await page.goto(listUrl())
  await waitForTable(page, agents)
  const pager = page.getByLabel(text(common, 'pagination.itemsPerPage'))
  await pager.selectOption('100')

  // One popup creates both kinds of record. The off-by-default switch makes a
  // standalone instance; toggling it changes the same dialog into a template.
  await page.getByTestId('agent-todo-create').click()
  let dialog = page.getByRole('dialog', { name: text(agents, 'todos.editor.todoDialogTitle') })
  const dialogId = await dialog.getAttribute('aria-labelledby')
  assert.equal(await page.getByRole('switch', { name: text(agents, 'todos.editor.saveAsTemplate') }).getAttribute('aria-checked'), 'false')
  const fields = dialog.getByRole('textbox')
  await fields.nth(0).fill('Standalone fixture to-do')
  await fields.nth(1).fill('Prepare fixture step')
  await fields.nth(2).fill('Write the standalone fixture instructions.')
  await dialog.getByRole('button', { name: text(agents, 'todos.editor.createTodo') }).click()
  let stored = await pageSnapshot(page)
  const standalone = stored.todos.find((todo) => todo.title === 'Standalone fixture to-do')
  assert.ok(standalone, `${privateFixtureEvidence}; standalone todo persisted in fixture storage`)
  assert.equal(standalone.templateId, null)
  assert.equal(standalone.templateVersion, null)
  assert.equal(standalone.createdByUserId, '11111111-1111-4111-8111-111111111111')
  await page.getByText('1–100 of 115', { exact: true }).waitFor()
  await page.reload()
  await waitForTable(page, agents)
  stored = await pageSnapshot(page)
  assert.ok(stored.todos.some((todo) => todo.id === standalone.id), 'standalone record survives browser reload in fixture storage')
  await page.getByRole('button', { name: text(common, 'pagination.nextPage') }).click()
  await page.getByRole('row').filter({ hasText: 'Standalone fixture to-do' }).waitFor()
  await page.getByRole('button', { name: text(common, 'pagination.previousPage') }).click()

  await page.getByTestId('agent-todo-create').click()
  dialog = page.getByRole('dialog', { name: text(agents, 'todos.editor.todoDialogTitle') })
  assert.equal(await dialog.getAttribute('aria-labelledby'), dialogId, 'same popup shell is used for either record type')
  const saveAsTemplate = page.getByRole('switch', { name: text(agents, 'todos.editor.saveAsTemplate') })
  await saveAsTemplate.click()
  dialog = page.getByRole('dialog', { name: text(agents, 'todos.editor.templateDialogTitle') })
  assert.equal(await saveAsTemplate.getAttribute('aria-checked'), 'true')
  const templateFields = dialog.getByRole('textbox')
  await templateFields.nth(0).fill('Shared popup template')
  await templateFields.nth(2).fill('New 1')
  await templateFields.nth(3).fill('Reusable template instructions.')
  await dialog.getByRole('button', { name: text(agents, 'todos.editor.saveTemplate') }).click()
  await page.getByText('1–100 of 116', { exact: true }).waitFor()
  stored = await pageSnapshot(page)
  const sharedPopupTemplate = stored.templates.find((template) => template.name === 'Shared popup template')
  assert.ok(sharedPopupTemplate, `${privateFixtureEvidence}; template persisted in fixture storage`)
  assert.equal(sharedPopupTemplate.visibility, 'private')
  assert.equal(stored.todos.filter((todo) => todo.title === 'Standalone fixture to-do').length, 1,
    'template creation did not create another todo')
  await page.getByRole('button', { name: text(common, 'pagination.nextPage') }).click()
  const sharedTemplateRow = page.getByRole('row').filter({ hasText: 'Shared popup template' })
  await sharedTemplateRow.waitFor()
  await sharedTemplateRow.getByRole('button').click()
  await page.getByTestId('agent-todo-template-detail').waitFor()
  const sourceTemplateBeforeCreate = (await pageSnapshot(page)).templates.find(
    (template) => template.id === sharedPopupTemplate.id,
  )
  assert.ok(sourceTemplateBeforeCreate)
  await page.getByRole('button', { name: text(agents, 'todos.detail.createFromTemplate') }).click()
  dialog = page.getByRole('dialog', { name: text(agents, 'todos.editor.todoDialogTitle') })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: text(agents, 'todos.editor.createTodo') }).click()
  await page.getByTestId('agent-todo-detail').waitFor()
  stored = await pageSnapshot(page)
  const createdFromTemplate = stored.todos.find((todo) => todo.templateId === sharedPopupTemplate.id)
  assert.ok(createdFromTemplate, 'Create to-do from template persists the template relationship')
  assert.equal(createdFromTemplate.visibility, 'private')
  assert.equal(createdFromTemplate.templateVersion, sourceTemplateBeforeCreate.version)
  assert.equal(createdFromTemplate.title, sourceTemplateBeforeCreate.name)
  assert.deepEqual(stored.templates.find((template) => template.id === sharedPopupTemplate.id),
    sourceTemplateBeforeCreate,
    'creating an instance leaves the source template unchanged')
  await page.getByRole('button', { name: text(agents, 'todos.detail.back') }).click()
  await waitForTable(page, agents)
  const templateEditRow = page.getByRole('row').filter({ hasText: 'Shared popup template' })
    .filter({ has: page.getByText(text(agents, 'todos.table.templatePill'), { exact: true }) })
  await templateEditRow.getByRole('button').click()
  await page.getByTestId('agent-todo-template-detail').waitFor()
  await page.getByRole('button', { name: text(agents, 'todos.templates.edit') }).click()
  dialog = page.getByRole('dialog', { name: text(agents, 'todos.editor.editTitle') })
  await dialog.waitFor()
  // An existing template saves as it changes: leaving the name is the save, and the dialog only closes.
  assert.equal(await dialog.getByRole('button', { name: text(agents, 'todos.editor.saveTemplate') }).count(), 0)
  const name = dialog.getByRole('textbox').nth(0)
  const writes = () => page.evaluate(() => window.__todoFixture.requests.filter((call) => call.startsWith('PUT ')))
  const initialWrites = await writes()
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 5000)))
  await name.fill('Incomplete rename')
  await name.fill('')
  await name.blur()
  await page.clock.runFor(1000)
  await dialog.getByText(text(agents, 'todos.editor.held')).waitFor()
  assert.deepEqual(await writes(), initialWrites, 'clearing the field retires the earlier valid draft')
  await name.fill('An edit about to be superseded')
  await page.evaluate((id) => window.__todoFixture.reviseTemplate(id), sharedPopupTemplate.id)
  await page.clock.runFor(1000)
  await dialog.getByText(text(common, 'autosave.conflict')).waitFor()
  assert.equal(await name.inputValue(), 'Revised in another window')
  await name.blur()
  assert.deepEqual(await writes(), initialWrites, 'a pending draft cannot overwrite the newer revision')
  await page.clock.resume()
  await dialog.getByRole('textbox').nth(0).fill('Shared popup template edited')
  await dialog.getByRole('textbox').nth(0).blur()
  await page.getByTestId('agent-todo-template-detail').getByRole('heading', { name: 'Shared popup template edited' }).waitFor()
  await dialog.getByRole('button', { name: text(agents, 'todos.editor.close') }).click()
  stored = await pageSnapshot(page)
  const editedTemplate = stored.templates.find((template) => template.id === sharedPopupTemplate.id)
  assert.equal(editedTemplate?.version, sourceTemplateBeforeCreate.version + 2, 'a new edit builds on the external revision')
  await checkRepeatedStep(page, editedTemplate, (key, values) => text(agents, `todos.${key}`, values))
  await page.getByRole('button', { name: text(agents, 'todos.templates.archive') }).click()
  await page.getByTestId('agent-todo-template-detail').getByText(text(agents, 'todos.templateStatus.archived'), { exact: true }).waitFor()
  await page.getByRole('button', { name: text(agents, 'todos.detail.back') }).click()
  await waitForTable(page, agents)
  await page.getByRole('row').filter({ hasText: 'Shared popup template edited' }).getByText(text(agents, 'todos.templateStatus.archived'), { exact: true }).waitFor()
  await page.getByRole('button', { name: text(common, 'pagination.previousPage') }).click()

  // The source is agent-authored, complete, noted and linked to a run/thread/
  // trigger. Conversion copies only reusable definition fields and leaves it intact.
  const sourceBefore = stored.todos.find((todo) => todo.id === snapshotTodoId)
  assert.ok(sourceBefore)
  await page.getByRole('row').filter({ hasText: snapshotTodoTitle }).getByRole('button').click()
  await page.getByRole('button', { name: text(agents, 'todos.detail.makeTemplate') }).click()
  dialog = page.getByRole('dialog', { name: text(agents, 'todos.editor.templateDialogTitle') })
  assert.equal(await page.getByRole('switch', { name: text(agents, 'todos.editor.saveAsTemplate') }).getAttribute('aria-checked'), 'true')
  const convertedName = await dialog.getByRole('textbox').nth(0).inputValue()
  assert.equal(convertedName, snapshotTodoTitle)
  assert.equal(await dialog.getByRole('textbox').nth(2).inputValue(), 'Write the rehearsal brief')
  assert.equal(await dialog.getByRole('textbox').nth(3).inputValue(), longInstructions)
  await dialog.getByRole('button', { name: text(agents, 'todos.editor.saveTemplate') }).click()
  stored = await pageSnapshot(page)
  const sourceAfter = stored.todos.find((todo) => todo.id === snapshotTodoId)
  assert.deepEqual(sourceAfter, sourceBefore, 'making a template leaves the source todo and its progress/run metadata unchanged')
  const converted = stored.templates.find((template) => template.name === snapshotTodoTitle)
  assert.ok(converted, 'the snapshot became a reusable template')
  assert.deepEqual(converted.steps.map(({ title, instructions }) => ({ title, instructions })),
    sourceBefore.steps.map(({ title, instructions }) => ({ title, instructions })))
  assert.ok(converted.steps.every((step) => !('status' in step) && !('note' in step) && !('completedAt' in step)),
    'template contains no progress, note or run state')
  assert.equal(converted.description, null)
  assert.equal(converted.proposedByRunId, null)
  await page.getByRole('button', { name: text(agents, 'todos.detail.back') }).click()
  await waitForTable(page, agents)
  await page.reload()
  await waitForTable(page, agents)
  await page.getByRole('row').filter({ hasText: snapshotTodoTitle }).getByText(text(agents, 'todos.table.templatePill'), { exact: true }).waitFor()
  await checkNoHorizontalOverflow(page)
  const listBeforeBrowserBack = page.url()
  const sourceTodoRow = page.getByRole('row').filter({ hasText: snapshotTodoTitle })
    .filter({ hasNot: page.getByText(text(agents, 'todos.table.templatePill'), { exact: true }) })
  await sourceTodoRow.getByRole('button').click()
  await page.getByTestId('agent-todo-detail').waitFor()
  await page.goBack()
  await page.waitForURL((url) => `${url.pathname}${url.search}` === new URL(listBeforeBrowserBack).pathname + new URL(listBeforeBrowserBack).search)
  await waitForTable(page, agents)
  await page.close()

  console.log(`Personal to-do table, pagination, shared editor, detail navigation and template snapshots pass. Browser fixture evidence: ${output}. ${privateFixtureEvidence}.`)
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
