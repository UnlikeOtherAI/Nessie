import assert from 'node:assert/strict'

import { address, calls, leftTo, openAt, shoot } from './helpers.mjs'

/**
 * Adding a listing: the model prefilled from the recommendation and changed,
 * Private chosen, a group unticked, a tool and an app switched off — and the
 * posted body asserted field by field, because a dialog that posts the
 * listing's choices instead of the installer's looks identical.
 */
export const installSteps = async (context, viewport) => {
  const before = process.argv.includes('--before')
  const page = await openAt(context, '/admin/agent-store')
  await page.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
  const dialog = page.getByRole('dialog', { name: 'Add Refund Desk to Customer Support' })
  await dialog.waitFor()
  await dialog.getByText('It starts with no history and can reach nothing you do not give it.', { exact: false }).waitFor()
  const form = dialog.getByTestId('install-listing-form')

  // The listing's recommended level, as this team is offered it.
  const model = form.getByTestId('install-model').getByRole('combobox')
  assert.equal(await model.inputValue(), 'Medium')
  assert.equal(await form.getByTestId('install-model-hint').innerText(), 'Published on GPT-5 mini.')
  assert.equal(await form.getByLabel('Name').inputValue(), 'Refund Desk')
  // Only what the listing has is offered, each with its true count.
  await form.getByLabel('Documents (3)').waitFor()
  await form.getByLabel('What it learned (6)').waitFor()
  await form.getByLabel('Checklists (1)').waitFor()
  await form.getByLabel('Schedules (1)').waitFor()
  assert.equal(await form.getByLabel('Instructions').isDisabled(), true)
  // An app is on only where this team has it connected.
  assert.equal(await form.getByTestId('install-app-stripe').getByRole('switch').getAttribute('aria-checked'), 'true')
  assert.equal(await form.getByTestId('install-app-zendesk').getByRole('switch').isDisabled(), true)
  await form.getByTestId('install-app-zendesk').getByText('Not connected here').waitFor()
  await form.getByTestId('install-app-northwind-erp').getByText('Not available on this Nessie').waitFor()
  assert.equal(
    await form.getByTestId('install-still-needs').innerText(),
    'After it is added it will still need: A mailbox of its own, Permission to send mail.',
  )
  await shoot(page, viewport, 'install-dialog')

  // Required choices explain themselves at the field after an attempted submit.
  await form.getByLabel('Name').fill(' ')
  if (!process.argv.includes('--before')) await form.getByTestId('install-submit').click()
  const nameField = form.getByLabel('Name')
  if (!process.argv.includes('--before')) {
    assert.equal(await nameField.getAttribute('aria-invalid'), 'true')
    const nameErrorId = await nameField.getAttribute('aria-describedby')
    assert.ok(nameErrorId)
    const nameError = form.locator(`#${nameErrorId}`)
    assert.equal(await nameError.getAttribute('role'), 'alert')
    const errorClass = await nameError.getAttribute('class')
    assert.match(errorClass ?? '', /text-xs/)
    assert.match(errorClass ?? '', /text-\[color:var\(--danger-text\)\]/)
  }
  await nameField.scrollIntoViewIfNeeded()
  await shoot(page, viewport, 'install-dialog-name-error')
  await form.getByLabel('Name').fill('Refund Desk')
  assert.equal(await form.getByLabel('Name').getAttribute('aria-invalid'), null)

  // Every choice is the installer's.
  await form.getByLabel('Name').fill('Refunds')
  await form.getByTestId('install-visibility').getByRole('radio', { name: 'Private' }).click()
  await model.click()
  await page.getByRole('listbox').getByText('High', { exact: true }).click()
  assert.equal(await model.inputValue(), 'High')
  await form.getByLabel('What it learned (6)').uncheck()
  await form.getByTestId('install-choose-tools').click()
  await form.getByTestId('install-tools').getByLabel('Web search').uncheck()
  await form.getByTestId('install-app-stripe').getByRole('switch').click()
  await shoot(page, viewport, 'install-dialog-changed')
  await form.getByTestId('install-submit').click()

  await page.getByTestId('left-to').waitFor()
  assert.equal(await leftTo(page), '/admin/agents/d0000000-0000-4000-8000-000000000099')
  // It says so in the installer's own name for it, on the agent's page it lands on.
  await page.getByText('Refunds is in your team.').waitFor()
  assert.deepEqual(await calls(page), [{
    body: {
      apps: [],
      include: { checklists: true, documents: true, learned: false, schedules: true },
      modelTier: 'high',
      name: 'Refunds',
      tools: ['kb_search', 'kb_page_read', 'todo_write'],
      visibility: 'private',
    },
    method: 'POST',
    path: '/api/v1/agents/agent-store/listings/refund-desk/install',
  }])
  await page.close()

  // A listing without a model recommendation still requires the installer to choose one.
  const missingModel = await openAt(context, '/admin/agent-store', { modelMissing: '1' })
  await missingModel.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
  const modelDialog = missingModel.getByRole('dialog', { name: 'Add Refund Desk to Customer Support' })
  const modelForm = modelDialog.getByTestId('install-listing-form')
  const modelField = modelForm.getByTestId('install-model').getByRole('combobox')
  assert.equal(await modelField.inputValue(), '')
  if (before) {
    assert.equal(await modelForm.getByTestId('install-submit').isDisabled(), true)
    assert.equal(await modelField.getAttribute('aria-invalid'), null)
    assert.equal(await modelField.getAttribute('aria-describedby'), null)
  } else {
    await modelForm.getByTestId('install-submit').click()
    await modelForm.getByText('Choose a model.', { exact: true }).waitFor()
    assert.equal(await modelField.getAttribute('aria-invalid'), 'true')
    const errorId = await modelField.getAttribute('aria-describedby')
    assert.ok(errorId)
    assert.equal(await modelForm.locator(`#${errorId}`).getAttribute('role'), 'alert')
  }
  assert.equal((await calls(missingModel)).filter((call) => call.path.endsWith('/install')).length, 0,
    'an unselected model does not send an install request')
  await shoot(missingModel, viewport, `install-model-required-${before ? 'before' : 'after'}`)
  await missingModel.close()

  // A refusal is said in words above the buttons, and the dialog stays.
  const refused = await openAt(context, '/admin/agent-store/refund-desk', { failInstall: '1' })
  await refused.getByTestId('agent-listing-add').click()
  const again = refused.getByRole('dialog')
  await again.getByTestId('install-submit').click()
  await again.getByText('One of your choices is no longer available. Close and try again.').waitFor()
  await again.getByTestId('install-listing-form').waitFor()
  await refused.close()

  // A link an agent writes can land on the dialog; the instruction is consumed.
  const linked = await openAt(context, '/admin/agent-store/refund-desk?add=true')
  const linkedDialog = linked.getByRole('dialog', { name: 'Add Refund Desk to Customer Support' })
  await linkedDialog.waitFor()
  assert.equal(await address(linked), '/admin/agent-store/refund-desk?install=refund-desk')
  await linkedDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await linkedDialog.waitFor({ state: 'hidden' })
  assert.equal(await address(linked), '/admin/agent-store/refund-desk')
  assert.deepEqual(await calls(linked), [], 'opening and dismissing the link never installs the agent')
  await linked.close()

  const target = '/admin/agent-store/refund-desk?install=refund-desk'
  for (const [mood, reason] of [
    [{ viewer: 'refused' }, 'You cannot add agents in this team. An owner or admin can.'],
    [{ manage: 'withdrawn' }, 'This listing is not in the store at the moment.'],
  ]) {
    const denied = await openAt(context, target, mood)
    const dialog = denied.getByRole('dialog')
    await dialog.getByTestId('install-refused').filter({ hasText: reason }).waitFor()
    assert.equal(await dialog.getByTestId('install-listing-form').count(), 0)
    assert.equal(await dialog.getByRole('button', { name: 'Retry' }).count(), 0)
    assert.deepEqual(await denied.evaluate(() => window.__agentStore.reads),
      { listing: 1, plan: 0, models: 0, tiers: 0 })
    assert.deepEqual(await calls(denied), [])
    await denied.close()
  }

  // A card's summary has no viewer decision. Its plan can still refuse the request.
  const shelf = await openAt(context, '/admin/agent-store', { viewer: 'refused' })
  await shelf.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
  await shelf.getByRole('dialog').getByText('You cannot add this agent here.', { exact: true }).waitFor()
  assert.deepEqual(await shelf.evaluate(() => window.__agentStore.reads),
    { listing: 0, plan: 1, models: 0, tiers: 0 })
  assert.deepEqual(await calls(shelf), [])
  await shelf.close()

  // Each read can fail separately. Never initialise a draft with partial choices.
  for (const failRead of ['plan', 'models', 'tiers']) {
    const interrupted = await openAt(context, target, { failRead })
    const dialog = interrupted.getByRole('dialog')
    const error = dialog.getByTestId('install-plan-error')
    await error.waitFor()
    assert.equal(await dialog.getByTestId('install-listing-form').count(), 0)
    await error.getByRole('button', { name: 'Retry', exact: true }).click()
    const recommendation = dialog.getByTestId('install-model').getByRole('combobox')
    assert.equal(await recommendation.inputValue(), 'Medium')
    assert.deepEqual(await interrupted.evaluate(() => window.__agentStore.reads),
      { listing: 1, plan: 1, models: 1, tiers: 1, [failRead]: 2 })
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(await calls(interrupted), [])
    await interrupted.close()
  }
}
