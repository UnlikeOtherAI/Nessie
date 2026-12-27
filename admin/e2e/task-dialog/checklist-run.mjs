import assert from 'node:assert/strict'

const openChecklist = async (page, url) => {
  await page.goto(url)
  await page.getByRole('tab', { name: 'Checklist', exact: true }).click()
}

const assertChecklistRecovery = async (page, base) => {
  await openChecklist(page, `${base}?scenario=details&checklist=recovery`)
  const failure = page.getByRole('alert').filter({ hasText: 'The checklist could not be loaded.' })
  await failure.getByRole('button', { name: 'Retry', exact: true }).click()
  const panel = page.getByTestId('task-checklist')
  const title = panel.getByLabel('Checklist title', { exact: true })
  await title.fill('Keep the draft')
  const create = panel.getByRole('button', { name: 'Create checklist', exact: true })
  await create.click()
  await panel.getByRole('alert').filter({ hasText: 'The service is temporarily unavailable.' }).waitFor()
  assert.equal(await title.inputValue(), 'Keep the draft')
  await create.click()
  await panel.getByLabel('New step', { exact: true }).waitFor()
  assert.equal(await panel.getByRole('alert').count(), 0)
  assert.equal(await title.inputValue(), 'Keep the draft')
  await title.fill('   ')
  await title.press('Enter')
  await panel.getByRole('alert').filter({ hasText: 'A checklist needs a title.' }).waitFor()
  assert.equal(await panel.getByRole('status').textContent(), '', 'a held title must not report a save')
  assert.equal(await title.getAttribute('aria-invalid'), 'true')
  const calls = await page.evaluate(() => window.taskDialogCalls.filter((entry) => entry.path.endsWith('/checklist')))
  assert.deepEqual(calls.filter((call) => call.method !== 'GET').map((call) => [call.method, call.body.title]),
    [['POST', 'Keep the draft'], ['POST', 'Keep the draft']])
  await title.fill('Corrected title')
  await title.press('Enter')
  await panel.getByText('Saved', { exact: true }).waitFor()
}

const assertChecklistViewer = async (page, base) => {
  await openChecklist(page, `${base}?scenario=viewer`)
  await page.getByText('This task has no checklist yet.').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Create checklist', exact: true }).count(), 0)
  await openChecklist(page, `${base}?scenario=viewer&checklist=filled`)
  const panel = page.getByTestId('task-checklist')
  await panel.getByRole('heading', { name: 'Review notes' }).waitFor()
  const completed = panel.getByRole('checkbox', { name: 'Complete Read the draft' })
  assert.equal(await completed.isChecked(), true)
  assert.equal(await completed.isDisabled(), true)
  const result = panel.getByLabel('Result for Read the draft')
  assert.equal(await result.inputValue(), 'Minor edits')
  assert.equal(await result.isEditable(), false)
  assert.equal(await panel.getByRole('button').count(), 0)
}

export const runChecklistProofs = async ({ page, base, shot }) => {
  for (const [name, viewport] of [['desktop', { width: 1440, height: 980 }], ['phone', { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport)
    await assertChecklistViewer(page, base)
    await assertChecklistRecovery(page, base)
    await openChecklist(page, `${base}?scenario=details`)
    await page.getByText('This task has no checklist yet.').waitFor()
    await page.getByLabel('Checklist title', { exact: true }).fill('Launch checks')
    await page.getByRole('button', { name: 'Create checklist', exact: true }).click()
    await page.getByLabel('New step', { exact: true }).fill('Verify build')
    await page.getByRole('button', { name: 'Add step', exact: true }).click()
    await page.getByText('Verify build', { exact: true }).waitFor()
    await page.getByLabel('New step', { exact: true }).fill('Check deployment')
    await page.getByRole('button', { name: 'Add step', exact: true }).click()
    await page.getByText('Check deployment', { exact: true }).waitFor()
    await page.getByLabel('Move Check deployment up', { exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[data-testid="checklist-step"] strong')?.textContent === 'Check deployment')
    const deployment = page.getByTestId('checklist-step').first()
    await deployment.getByRole('button', { name: 'Edit step', exact: true }).click()
    // Each field saves when it is left: there is no Save button on a step or the title.
    await deployment.getByLabel('Step title', { exact: true }).fill('Verify deployment')
    await deployment.getByLabel('Step title', { exact: true }).press('Enter')
    await deployment.getByLabel('Instructions', { exact: true }).fill('Read the health response.')
    await deployment.getByLabel('Instructions', { exact: true }).blur()
    await page.getByText('Verify deployment', { exact: true }).waitFor()
    await deployment.getByRole('button', { name: 'Edit step', exact: true }).click()
    await page.getByLabel('Complete Verify deployment', { exact: true }).check()
    await deployment.getByLabel('Result for Verify deployment', { exact: true }).fill('Healthy at the expected revision.')
    await deployment.getByLabel('Result for Verify deployment', { exact: true }).blur()
    await page.getByTestId('task-checklist').getByRole('status').getByText('Saved', { exact: true }).waitFor()
    await page.getByLabel('Checklist title', { exact: true }).fill('Release checklist')
    await page.getByLabel('Checklist title', { exact: true }).press('Enter')
    assert.equal(await page.getByRole('button', { name: /^Save/ }).count(), 0, 'the checklist has no Save button')
    await page.getByLabel('Remove Verify build', { exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="checklist-step"]').length === 1)
    assert.equal(await page.getByLabel('Complete Verify deployment', { exact: true }).isChecked(), true)
    assert.equal(await deployment.getByLabel('Result for Verify deployment', { exact: true }).inputValue(),
      'Healthy at the expected revision.')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    const calls = await page.evaluate(() => window.taskDialogCalls ?? [])
    assert.equal(calls.some((entry) => entry.path.includes('todo-templates')), false)
    await page.evaluate(() => { for (const element of document.querySelectorAll('*')) element.scrollTop = 0 })
    await page.screenshot({ path: shot(`checklist-${name}.png`), fullPage: true })
  }
}

export const runChecklistAccessProofs = async ({ page, base, shot }) => {
  for (const [name, viewport] of [['desktop', { width: 1440, height: 980 }], ['phone', { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport)
    await page.goto(`${base}?scenario=checklist-access`)
    await page.getByRole('searchbox').fill('Checklist')
    const create = page.locator('#agent-tool-ticket_checklist_apply').getByRole('switch')
    assert.equal(await create.getAttribute('aria-checked'), 'true')
    assert.equal(await create.isDisabled(), true)
    assert.equal(await page.getByText('Included with ticket access.', { exact: true }).count(), 3)
    await page.getByRole('button', { name: 'Remove ticket access', exact: true }).click()
    assert.equal(await create.getAttribute('aria-checked'), 'false')
    assert.equal(await create.isDisabled(), false)
    await create.click()
    assert.equal(await create.getAttribute('aria-checked'), 'true')
    await page.getByRole('button', { name: 'Restore ticket access', exact: true }).click()
    assert.equal(await create.isDisabled(), true)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({ path: shot(`checklist-access-${name}.png`), fullPage: true })
  }
}
