import assert from 'node:assert/strict'
import { assertNoSidewaysScroll, openDialog, openPage, posted } from './helpers.mjs'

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
      await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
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
    await run.click()
    await page.getByText('Check the links').waitFor()
    await page.getByRole('button', { name: 'Cancel' }).click()
    assert.equal((await posted(page)).length, 1)
    await run.click()
    await page.getByText('Start this ticket with CTO?').waitFor()
    await assertNoSidewaysScroll(page, 'review')
    await page.getByRole('button', { name: 'Start this ticket' }).click()
    await page.getByRole('status').waitFor()
    const requests = await posted(page)
    assert.equal(requests.length, 3)
    for (const review of requests.slice(0, 2)) assert.equal(review.path, requests[2].path + '/confirmation')
    assert.deepEqual(requests[2].body, { nonce: 'single', proof: 'fixture', expires: 42 })
    assert.deepEqual(errors, [])
  } finally { await context.close() }
}
