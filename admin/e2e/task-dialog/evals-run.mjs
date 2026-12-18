import assert from 'node:assert/strict'

/**
 * Evals in the ticket dialog (docs/standards/ticket-activity.md → "Ticket
 * evals"): add by Enter and by the button, tick, open an eval, describe it,
 * add a link (an unsafe address is held in its field), reorder and remove —
 * every change saved with no Save button — on a desktop and a phone.
 */
export const runEvalProofs = async ({ page, base, shot }) => {
  for (const [name, viewport] of [['desktop', { width: 1440, height: 980 }], ['phone', { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport)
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
