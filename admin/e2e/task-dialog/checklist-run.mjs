import assert from 'node:assert/strict'

export const runChecklistProofs = async ({ page, base, shot }) => {
  for (const [name, viewport] of [['desktop', { width: 1440, height: 980 }], ['phone', { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport)
    await page.goto(`${base}?scenario=details`)
    await page.getByRole('tab', { name: 'Checklist', exact: true }).click()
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
