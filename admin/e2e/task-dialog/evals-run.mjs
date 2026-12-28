import assert from 'node:assert/strict'

async function checkEvalEditRecovery(page, base) {
  await page.goto(`${base}?scenario=details&evals=edits`)
  const section = page.getByTestId('task-evals')
  const retry = section.getByRole('button', { name: 'Retry', exact: true })
  await section.getByRole('button', { name: 'Earlier check', exact: true }).click()
  await section.getByRole('button', { name: 'Edit', exact: true }).click()
  const description = section.getByLabel('Description', { exact: true })
  await description.fill('Ask the reviewer')
  await description.blur()
  await retry.waitFor()
  await section.getByRole('checkbox', { name: 'Earlier check', exact: true }).check()
  await section.getByText('Evals · 1 of 1 ticked · 100%').waitFor()
  await retry.waitFor()
  assert.equal(await description.inputValue(), 'Ask the reviewer')
  await retry.click()
  await section.getByText('Saved', { exact: true }).waitFor()
  const actions = await page.evaluate(() => window.taskDialogCalls
    .filter(call => call.path.endsWith('/evals') && call.method === 'PATCH')
    .map(({ body }) => [body.action, body.description ?? body.checked]))
  assert.deepEqual(actions, [['update', 'Ask the reviewer'], ['update', true], ['update', 'Ask the reviewer']])
}

async function checkEvalRecovery(page, base) {
  await page.goto(`${base}?scenario=details&evals=recovery&holdEval`)
  await page.getByText('The evals could not be loaded.').waitFor()
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  const section = page.getByTestId('task-evals')
  const title = section.getByLabel('New eval', { exact: true })
  const method = section.getByLabel('Eval method', { exact: true })
  const add = section.getByRole('button', { name: 'Add eval', exact: true })
  const retry = section.getByRole('button', { name: 'Retry', exact: true })
  await title.fill('Review the checkout')
  await method.selectOption('sandbox_ticket')
  await section.getByRole('button', { name: 'Earlier check', exact: true }).click()
  await section.getByLabel('Remove Earlier check', { exact: true }).click()
  await section.getByText('No evals yet. Add the checks that tell you this ticket is done.').waitFor()
  assert.equal(await method.inputValue(), 'sandbox_ticket', 'removing another eval must not reset the method')
  await title.press('Enter')
  await page.waitForFunction(() => Boolean(window.releaseEval))
  for (const control of [title, method, add]) assert.equal(await control.isDisabled(), true)
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.releaseEval())
  await retry.waitFor()
  assert.equal(await title.inputValue(), 'Review the checkout')
  assert.equal(await method.inputValue(), 'sandbox_ticket')
  await method.selectOption('http_get')
  assert.equal(await retry.count(), 0, 'a missing path must not retry the old method')
  assert.equal(await add.isDisabled(), true)
  await title.fill('Review the basket')
  await method.selectOption('observed_flow')
  await retry.click()
  await section.getByRole('checkbox', { name: 'Review the basket', exact: true }).waitFor()
  assert.equal(await title.inputValue(), '')
  assert.equal(await method.inputValue(), '')
  assert.equal(await section.getByTestId('task-eval').count(), 1)
  const calls = await page.evaluate(() => window.taskDialogCalls.filter(call => call.path.endsWith('/evals')))
  assert.equal(calls.filter(call => call.method === 'GET').length, 2)
  assert.deepEqual(calls.filter(call => call.body?.action === 'add').map(({ body }) => [body.title, body.liveVerification]), [
    ['Review the checkout', { method: 'sandbox_ticket' }],
    ['Review the basket', { method: 'observed_flow', mutates: false }],
  ])
}

/**
 * Evals in the ticket dialog (docs/standards/ticket-activity.md → "Ticket
 * evals"): add by Enter and by the button, tick, open an eval, describe it,
 * add a link (an unsafe address is held in its field), reorder and remove —
 * every change saved with no Save button — on a desktop and a phone.
 */
export const runEvalProofs = async ({ page, base, shot }) => {
  for (const [name, viewport] of [['desktop', { width: 1440, height: 980 }], ['phone', { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport)
    await checkEvalRecovery(page, base)
    await checkEvalEditRecovery(page, base)
    await page.goto(`${base}?scenario=details`)
    const section = page.getByTestId('task-evals')
    await section.getByText('No evals yet. Add the checks that tell you this ticket is done.').waitFor()
    await section.getByLabel('New eval', { exact: true }).fill('Export opens in Excel')
    await section.getByLabel('New eval', { exact: true }).press('Enter')
    await section.getByLabel('New eval', { exact: true }).fill('Spec approved')
    await section.getByRole('button', { name: 'Add eval', exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="task-eval"]').length === 2)
    await section.getByLabel('Export opens in Excel', { exact: true }).check()
    await section.getByText('Evals · 1 of 2 ticked · 50%').waitFor()

    const second = section.getByTestId('task-eval').nth(1)
    await second.locator('[data-task-eval-open]').click()
    await second.getByText('No description or links yet.').waitFor()
    await second.getByRole('button', { name: 'Edit', exact: true }).click()
    await second.getByLabel('Description', { exact: true }).fill('Jana signs the spec off.')
    await second.getByRole('button', { name: 'Add link', exact: true }).click()
    await second.getByLabel('Address of link 1', { exact: true }).fill('//elsewhere.example')
    await second.getByText(/Use an address in Nessie that starts with \//).waitFor()
    await second.getByLabel('Address of link 1', { exact: true }).fill('https://example.com/policy')
    await second.getByLabel('Name of link 1', { exact: true }).fill('Approval policy')
    await second.getByLabel('Name of link 1', { exact: true }).blur()
    await page.waitForFunction(() => window.taskDialogCalls.some((call) => call.path.endsWith('/evals')
      && call.method === 'PATCH' && call.body.links?.some((link) => link.label === 'Approval policy'
        && link.url === 'https://example.com/policy')))
    await second.getByRole('button', { name: 'Done', exact: true }).click()
    await second.getByRole('link', { name: 'Approval policy' }).waitFor()
    await second.getByText('Jana signs the spec off.').waitFor()
    assert.equal(await page.getByRole('button', { name: /^Save/ }).count(), 0, 'evals have no Save button')
    const sent = await page.evaluate(() => (window.taskDialogCalls ?? []).filter((call) => call.path.endsWith('/evals')
      && call.method === 'PATCH').map((call) => call.body))
    assert.ok(sent.every((body) => !JSON.stringify(body).includes('//elsewhere.example')), 'the unsafe address was never sent')
    await page.screenshot({ path: shot(`evals-${name}-details.png`), fullPage: true })

    await section.getByLabel('Move Spec approved up', { exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[data-testid="task-eval"] [data-task-eval-open]')
      ?.textContent?.includes('Spec approved'))
    await section.getByLabel('Remove Spec approved', { exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="task-eval"]').length === 1)
    await section.getByText('Evals · 1 of 1 ticked · 100%').waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  }
}
