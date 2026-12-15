import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { SHOTS, assertNoSidewaysScroll, openPage, posted, settled } from './helpers.mjs'

const PA_ID = '60000000-0000-4000-8000-000000000050'
const PA_DM = '60000000-0000-4000-8000-000000000051'
const WORKFLOW_TYPES = ['manual', 'scheduled', 'interval', 'webhook', 'event']
const AGENT_ONLY = /ticket_changed|document_changed|Ticket change|Document change/
const radioValues = (dialog) => dialog.getByRole('group', { name: 'Trigger type' })
  .locator('input[type="radio"]').evaluateAll((nodes) => nodes.map((node) => node.value))
const optionValues = (select) => select.locator('option').evaluateAll((nodes) => nodes.map((node) => node.value))

/** Saved email tasks stay reachable in the owner's PA conversation at both widths. */
export const personalAssistantPanel = async (browser, { name, options, assertTargetLocked }) => {
  const width = options.viewport.width
  const { context, errors, page } = await openPage(browser, options, 'pa')
  const panel = page.getByTestId('agent-trigger-panel')
  await panel.getByText('Only you see these: each one runs as you and answers in this conversation.', {
    exact: false,
  }).waitFor()
  await page.screenshot({ path: resolve(SHOTS, `pa-panel-${width}.png`) })
  await page.getByTestId('agent-trigger-create').click()
  const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
  await dialog.waitFor()
  await settled(page)
  await dialog.getByText('Choose what wakes up Personal Assistant and how it should run.').waitFor()
  await assertTargetLocked(dialog, `${name} PA panel`)
  assert.deepEqual(await radioValues(dialog), WORKFLOW_TYPES, `${name}: the PA holds no ticket or document trigger`)
  assert.doesNotMatch(await dialog.evaluate((node) => node.outerHTML), AGENT_ONLY, `${name}: neither is named`)
  const channel = dialog.locator('#trigger-channel')
  assert.deepEqual(await optionValues(channel), [PA_DM], `${name}: only the reader's own PA conversation`)
  assert.equal(await channel.inputValue(), PA_DM)
  await assertNoSidewaysScroll(page, `${name} PA panel`)
  await page.screenshot({ path: resolve(SHOTS, `pa-panel-create-${width}.png`) })
  {
    await dialog.getByText('Event', { exact: true }).click()
    await dialog.getByLabel('Trigger name').fill('Inbound mail')
    await dialog.getByLabel('Instructions', { exact: true })
      .fill('Read each new business email and tell me what needs attention.')
    await dialog.getByLabel('Mailbox', { exact: true }).selectOption('0')
    assert.equal(await dialog.getByLabel('Event names', { exact: true }).count(), 0)
    assert.equal(await dialog.getByLabel('Event filter JSON', { exact: true }).count(), 0)
    await page.screenshot({ path: resolve(SHOTS, `pa-mail-instructions-${width}.png`) })
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const [created] = await posted(page)
    assert.equal(created.path, `/api/v1/workflows/agents/${PA_ID}/email-trigger`)
    assert.equal(created.body.replyBehavior, 'review')
    assert.equal(created.body.targetChannelId, PA_DM)
    assert.equal(created.body.targetThreadId, '60000000-0000-4000-8000-000000000099')
    assert.deepEqual(created.body.account, { kind: 'mailbox', id: '60000000-0000-4000-8000-000000000082' })
    assert.equal(created.body.instructions, 'Read each new business email and tell me what needs attention.')
  }
  assert.deepEqual(errors, [], `${name}: no page errors`)
  await context.close()
}

export const savedScheduleEdit = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, errors, page } = await openPage(browser, options, 'pa-edit')
  const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
  await dialog.waitFor()
  await dialog.getByRole('switch', { name: 'Roll quiet runs into one status message' }).click()
  await assertNoSidewaysScroll(page, `${name} saved schedule edit`)
  // The switch saves when it is pressed.
  await page.waitForFunction((count) => window.__agentTriggersFixture.posted.length >= count, 1)
  await page.screenshot({ path: resolve(SHOTS, `pa-settings-only-edit-${width}.png`) })
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
  await dialog.waitFor({ state: 'detached' })
  const [updated] = await posted(page)
  assert.equal(updated.path, '/api/v1/workflows/triggers/60000000-0000-4000-8000-000000000052')
  const body = JSON.parse(JSON.stringify(updated.body))
  assert.deepEqual(body.config, { rollingStatus: true })
  assert.equal(Object.hasOwn(body, 'nextRunAt'), false)
  assert.equal(Object.hasOwn(body, 'targetThreadId'), false)
  assert.deepEqual(errors, [])
  await context.close()
}
