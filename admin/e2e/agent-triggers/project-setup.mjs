import assert from 'node:assert/strict'
import { assertNoSidewaysScroll, openDialog, openPage, posted } from './helpers.mjs'

// Use the actual page tool and the same DOM React renders. A script cannot
// obtain a target lease or bypass the exclusion with HTMLElement.click().
async function humanOnly(page, button) {
  const result = await button.evaluate(async element => {
    const { createPageTools } = await import('/e2e/agent-triggers/page-tools.ts')
    const tools = createPageTools({ document, roots: () => [document.body], epoch: () => 'setup',
      showHelp: () => {}, back: () => {} })
    try {
      const snapshot = await tools.execute('page_inspect', {})
      const target = snapshot.value.controls.find(item => tools.resolveControl(item.ref) === element)
      const click = await tools.execute('page_click', { ref: target?.ref ?? 'unavailable' })
      element.click()
      return [snapshot.status, Boolean(target), click.status]
    } finally { tools.dispose() }
  })
  assert.deepEqual(result, ['observed', false, 'failed'])
  assert.equal(await button.isVisible(), true)
}

export const projectSetup = async (browser, options) => {
  for (const admission of ['assignment_and_column', 'manual']) {
    const { context, dialog, errors, page } = await openDialog(browser, options, 'ticket')
    try {
      await dialog.locator('input[value="ticket_changed"]').check()
      await dialog.locator('#ticket-trigger-board option', { hasText: 'Engineering' }).waitFor({ state: 'attached' })
      await dialog.locator('#ticket-admission').selectOption(admission)
      await dialog.getByLabel('Trigger name').fill('CTO setup')
      await dialog.locator('#ticket-instructions-general').fill('Read the brief and verify the Evals.')
      if (admission !== 'manual') await dialog.getByRole('checkbox', { name: 'In progress' }).first().check()
      await assertNoSidewaysScroll(page, admission)
      const save = dialog.getByRole('button', { name: 'Create trigger', exact: true })
      if (admission !== 'manual') {
        await dialog.getByLabel('Trigger name').fill('Overlapping rule')
        await save.click()
        await dialog.getByText('Another assignment rule covers these ticket types. Choose different types.', { exact: true }).waitFor()
        const field = dialog.locator('#ticket-admission')
        assert.equal(await field.getAttribute('aria-invalid'), 'true')
        assert.equal(await field.getAttribute('aria-describedby'), 'admission-error')
        assert.equal(await dialog.locator('#admission-error').evaluate(element =>
          element.parentElement.parentElement.classList.contains('md:col-span-2')), true)
        await dialog.getByLabel('Trigger name').fill('CTO setup')
      }
      await save.click()
      await dialog.waitFor({ state: 'detached' })
      const [created] = await posted(page)
      const config = created.body.config
      assert.equal(config.admission, admission)
      assert.equal(config.onAssignment, admission !== 'manual')
      if (admission === 'manual') assert.equal(config.pickup, null)
      else assert.equal(config.pickup.assignOnPickup, false)
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
  const { context, errors, page } = await openPage(browser, options, 'start-ticket')
  try {
    const run = page.getByRole('button', { name: 'Run now' })
    await humanOnly(page, run)
    assert.equal((await posted(page)).length, 0)
    await run.click()
    await page.getByText('Check the links').waitFor()
    assert.equal(await page.getByText('/check', { exact: true }).count(), 1)
    await page.getByRole('button', { name: 'Cancel' }).click()
    assert.equal((await posted(page)).length, 1)
    await run.click()
    await page.getByText('Start this ticket with CTO?').waitFor()
    await assertNoSidewaysScroll(page, 'review')
    const confirm = page.getByRole('button', { name: 'Start this ticket' })
    await humanOnly(page, confirm)
    assert.equal((await posted(page)).length, 2)
    await confirm.click()
    await page.getByRole('status').waitFor()
    const requests = await posted(page)
    assert.equal(requests.length, 3)
    for (const review of requests.slice(0, 2)) assert.equal(review.path, requests[2].path + '/confirmation')
    assert.deepEqual(requests[2].body, { nonce: 'single', proof: 'fixture', expires: 42 })
    assert.deepEqual(errors, [])
  } finally { await context.close() }
}
