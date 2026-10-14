import assert from 'node:assert/strict'
import { assertNoSidewaysScroll, openDialog, openPage, posted, settled, shot } from './helpers.mjs'

const PA_ID = '60000000-0000-4000-8000-000000000050'
const PA_DM = '60000000-0000-4000-8000-000000000051'
const CHILD = '60000000-0000-4000-8000-000000000085'
const ENDPOINT = '60000000-0000-4000-8000-000000000084'

/** Setup and Edit give the captured launch person a doorway without joining or rewriting the trigger. */
export const emailDestinationMembershipJourneys = async (browser, { name, options }) => {
  for (const edit of [false, true]) {
    const scenario = (edit ? 'email-review-edit' : 'email-review') + '&join-required=1'
    const opened = edit ? await openPage(browser, options, scenario) : await openDialog(browser, options, scenario)
    const { context, page, errors } = opened
    try {
      const dialog = page.getByRole('dialog')
      if (!edit) {
        await dialog.getByLabel('Trigger name').fill('Project email')
        await dialog.getByLabel('Mailbox', { exact: true }).selectOption('0')
      }
      await dialog.getByLabel('Channel', { exact: true }).selectOption({ label: 'Nessie / #engineering' })
      await dialog.getByRole('button', { name: edit ? 'Save changes' : 'Create trigger', exact: true }).click()
      await dialog.getByRole('alert').filter({ hasText: 'The person who set up this email trigger needs to join this channel.' }).waitFor()
      const link = dialog.getByRole('link', { name: 'Open channel to join', exact: true })
      await page.waitForFunction(() => {
        const link = document.querySelector('[data-testid="email-join-channel"]')
        const box = link?.getBoundingClientRect()
        return box && box.top >= 0 && box.bottom <= innerHeight && document.activeElement === link
      })
      assert.equal(await link.getAttribute('href'), '/channels/60000000-0000-4000-8000-000000000002')
      assert.equal(await dialog.isVisible(), true, 'the refused draft remains open')
      assert.equal((await posted(page)).length, 1, 'no silent membership or second configuration write')
      await snapshot(page, 'email-join-required-' + (edit ? 'edit' : 'create'), options.viewport.width)
      assert.deepEqual(errors, [], name)
    } finally { await context.close() }
  }
}

const chooseAction = async (page, label) => {
  const radio = page.getByRole('radio', { name: label, exact: true })
  if (await radio.count() && await radio.isVisible()) await radio.click()
  else {
    await page.getByRole('button', { name: 'What happens next', exact: true }).click()
    await page.getByRole('option', { name: label, exact: true }).click()
  }
}

const snapshot = async (page, label, width) => {
  await settled(page)
  await assertNoSidewaysScroll(page, label)
  await page.screenshot({ path: shot(label, width), fullPage: true })
}

/** The common Email received builder and actual source rows, at phone and desktop widths. */
export const emailReceivedJourneys = async (browser, { name, options }) => {
  const width = options.viewport.width
  {
    const { context, page, errors } = await openPage(browser, options, 'email-dashboard')
    const panels = page.getByTestId('agent-trigger-panel')
    await panels.first().getByTestId('clients-email-trigger-source').first().waitFor()
    for (const index of [1, 2]) {
      const dashboard = panels.nth(index)
      assert.equal(await dashboard.getByTestId('agent-trigger-create').count(), 0,
        'a dashboard keeps its own existing read-only trigger surface')
      assert.equal(await dashboard.getByTestId('clients-email-trigger-source').count(), 0,
        'cached agent-wide Clients sources never leak into an explicitly scoped dashboard list')
    }
    await snapshot(page, 'email-dashboard-scope', width)
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, dialog, page, errors } = await openDialog(browser, options, 'email-review&no-access=1')
    await dialog.getByLabel('Trigger name').fill('New decisions agent')
    await dialog.getByLabel('Mailbox', { exact: true }).selectOption({ label: 'Decisions · hello@example.test' })
    await dialog.getByText('This agent needs mailbox read access', { exact: false }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Create trigger', exact: true }).isDisabled(), true)
    assert.equal((await posted(page)).length, 0, 'discovering a mailbox never grants access or saves a wake')
    await snapshot(page, 'email-new-agent-access-blocker', width)
    const access = dialog.getByRole('link', { name: 'Open account Access', exact: true })
    assert.equal(await access.getAttribute('href'), '/admin/email-addresses/mailbox:60000000-0000-4000-8000-000000000081')
    await access.click()
    await page.getByTestId('email-doorway').getByText('/admin/email-addresses/mailbox:').waitFor()
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, dialog, page, errors } = await openDialog(browser, options, 'email-review')
    await dialog.getByLabel('Trigger name').fill('Review support email')
    await dialog.getByLabel('Mailbox', { exact: true }).selectOption('0')
    assert.equal(await dialog.getByLabel('Event names', { exact: true }).count(), 0)
    assert.equal(await dialog.getByLabel('Event filter JSON', { exact: true }).count(), 0)
    await dialog.getByLabel('Channel', { exact: true }).selectOption({ label: 'Nessie / #engineering' })
    await dialog.getByLabel('Instructions', { exact: true }).fill('Přečti e-mail, odpověď připrav ke kontrole.')
    await snapshot(page, 'email-review', width)
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const [created] = await posted(page)
    assert.equal(created.path, '/api/agents/60000000-0000-4000-8000-000000000001/email-trigger')
    assert.equal(created.body.replyBehavior, 'review')
    assert.equal(created.body.targetChannelId, '60000000-0000-4000-8000-000000000002',
      'shared Review keeps the visibly selected bound project channel')
    assert.equal(created.body.account.kind, 'mailbox')
    assert.equal(Object.hasOwn(created.body, 'config'), false)
    assert.equal(Object.hasOwn(created.body, 'approved'), false)
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, page, errors } = await openPage(browser, options, 'email-review-edit')
    const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
    await dialog.getByLabel('Channel', { exact: true }).selectOption({ label: 'Nessie / #engineering' })
    await snapshot(page, 'email-shared-edit-destination', width)
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const [updated] = await posted(page)
    assert.equal(updated.path, '/api/triggers/60000000-0000-4000-8000-000000000086')
    assert.equal(updated.body.targetChannelId, '60000000-0000-4000-8000-000000000002')
    assert.deepEqual(updated.body.config.filter, { connectionId: '60000000-0000-4000-8000-000000000081' })
    assert.equal(Object.hasOwn(updated.body.config, 'emailSource'), false,
      'the generic Edit request cannot author the protected email source')
    const readback = await page.evaluate(() => window.__emailTriggerReadback)
    assert.equal(readback.id, '60000000-0000-4000-8000-000000000086')
    assert.equal(readback.targetChannelId, updated.body.targetChannelId)
    assert.deepEqual(readback.config.filter, updated.body.config.filter)
    assert.deepEqual(readback.config.emailSource,
      { version: 1, account: { kind: 'mailbox', id: '60000000-0000-4000-8000-000000000081' } })
    await page.getByText('CTO in Nessie / #engineering', { exact: true }).waitFor()
    await snapshot(page, 'email-shared-edit-readback', width)
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, dialog, page, errors } = await openDialog(browser, options, 'email-review&inbox-conflict=1')
    await dialog.getByLabel('Trigger name').fill('Conflicting Inbox')
    await dialog.getByLabel('Mailbox', { exact: true }).selectOption('0')
    await dialog.getByText('Inbox has a conflicting incoming action.', { exact: false }).waitFor()
    const doorway = dialog.getByRole('link', { name: 'Incoming mail actions', exact: true })
    assert.match(await doorway.getAttribute('href'), /^\/admin\/email-addresses\/mailbox:/)
    await snapshot(page, 'email-inbox-conflict', width)
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Inbox has a conflicting incoming action.' }).waitFor()
    assert.equal((await posted(page)).length, 1)
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, dialog, page, errors } = await openDialog(browser, options, 'email-review')
    await dialog.getByLabel('Mailbox', { exact: true }).selectOption('0')
    await chooseAction(page, 'Prepare a reply')
    assert.equal(await dialog.getByLabel('Trigger name').count(), 0, 'a real Clients role has no synthetic trigger name')
    const instructions = dialog.getByRole('link', { name: 'Open Instructions', exact: true })
    assert.equal(await instructions.getAttribute('href'), '/admin/agents/60000000-0000-4000-8000-000000000001?tab=instructions')
    await snapshot(page, 'email-clients-instructions-doorway', width)
    await instructions.click()
    await page.getByTestId('email-doorway').getByText('/admin/agents/60000000-0000-4000-8000-000000000001?tab=instructions').waitFor()
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, dialog, page, errors } = await openDialog(browser, options, 'email-review')
    await dialog.getByLabel('Mailbox', { exact: true }).selectOption('0')
    await chooseAction(page, 'Prepare a reply')
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    await page.getByTestId('email-doorway').getByText('/comms/accounts/' + ENDPOINT).waitFor()
    const [created] = await posted(page)
    assert.equal(created.body.replyBehavior, 'draft')
    assert.equal(created.body.instructions, '', 'Clients retains its existing agent instructions')
    assert.equal(Object.hasOwn(created.body, 'config'), false)
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, dialog, page, errors } = await openDialog(browser, options, 'email-private')
    await dialog.getByLabel('Trigger name').fill('Colleague decisions')
    await dialog.getByLabel('Mailbox', { exact: true }).selectOption('0')
    await chooseAction(page, 'Reply automatically')
    await dialog.getByText('Automatic replies need a separate approval', { exact: false }).waitFor()
    await dialog.getByLabel('Only reply to', { exact: true }).selectOption('60000000-0000-4000-8000-000000000083')
    await dialog.getByLabel('Instructions', { exact: true }).fill('Only share decisions after the owner has approved this scope.')
    await snapshot(page, 'email-private-owner-review', width)
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    await page.getByTestId('email-doorway').waitFor()
    await page.getByRole('heading', { name: 'Automatic replies', exact: true }).waitFor()
    await page.getByText('Automatic replies are off.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Allow automatic replies', exact: true }).count(), 0)
    await snapshot(page, 'email-private-saved-consent-doorway', width)
    const [created] = await posted(page)
    assert.equal(created.path, '/api/agents/' + PA_ID + '/email-trigger')
    assert.equal(created.body.targetChannelId, PA_DM)
    assert.equal(created.body.targetThreadId, CHILD, 'the current child conversation is preserved')
    assert.equal(created.body.replyBehavior, 'automatic')
    assert.equal(Object.hasOwn(created.body, 'approved'), false)
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, page, errors } = await openPage(browser, options, 'email-sources')
    await page.getByTestId('clients-email-trigger-source').first().waitFor()
    assert.equal(await page.getByTestId('clients-email-trigger-source').count(), 2)
    await page.getByText('Not receiving Inbox email', { exact: true }).waitFor()
    await page.getByText('A generic incoming reader owns Inbox arrivals.', { exact: false }).waitFor()
    assert.equal(await page.getByText('Nothing automatic', { exact: false }).count(), 0)
    await snapshot(page, 'email-clients-derived-sources', width)
    await page.getByRole('link', { name: 'Manage this source in Clients', exact: true }).first().click()
    await page.getByTestId('email-doorway').getByText('/comms/accounts/' + ENDPOINT).waitFor()
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, page, errors } = await openPage(browser, options, 'email-legacy')
    await page.getByText('Business · business@example.test', { exact: true }).first().waitFor()
    assert.equal(await page.getByText('comms.email.received', { exact: false }).count(), 0)
    await snapshot(page, 'email-legacy-readable-source', width)
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, page, errors } = await openPage(browser, options, 'email-legacy-edit')
    const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
    await dialog.getByLabel('Mailbox', { exact: true }).waitFor()
    assert.equal(await dialog.getByLabel('Mailbox', { exact: true }).isDisabled(), true)
    await dialog.getByLabel('Instructions', { exact: true }).fill('A deliberate update to the existing notification.')
    await snapshot(page, 'email-legacy-edit', width)
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const [saved] = await posted(page)
    assert.deepEqual(saved.body.config.filter, { source: 'mailbox', connectionId: '60000000-0000-4000-8000-000000000082' })
    assert.equal(Object.hasOwn(saved.body.config, 'emailSource'), false)
    assert.deepEqual(errors, [], name)
    await context.close()
  }
  {
    const { context, page, errors } = await openPage(browser, options, 'email-private-panel&viewer=author')
    await page.getByTestId('agent-trigger-row').waitFor()
    assert.equal(await page.getByTestId('agent-trigger-row').count(), 1, 'the panel explicitly selects the current thread')
    assert.equal(await page.getByText('Home notification', { exact: true }).count(), 0)
    await snapshot(page, 'email-private-conversation-panel', width)
    await page.getByTestId('agent-trigger-create').click()
    const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
    await dialog.getByLabel('Trigger name').fill('Private member email watch')
    await dialog.getByLabel('Mailbox', { exact: true }).selectOption('0')
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const [created] = await posted(page)
    assert.equal(created.body.targetThreadId, CHILD)
    assert.deepEqual(errors, [], name)
    await context.close()
  }
}
