import assert from 'node:assert/strict'

import { assertNoSidewaysScroll, openDialog, openPage, posted, settled, shot } from './helpers.mjs'

/**
 * The internal-event half of the agent-triggers runner
 * (docs/standards/internal-events.md → "The admin"), over the finance example
 * the fixture registers as a feature would:
 *
 * - "What happens" lists the catalogue by label, with what the chosen event
 *   does under it, and "Another event (advanced)" last, which is today's
 *   names and filter;
 * - the chosen event's own form, only public project channels for an event
 *   whose threads open there and why, a server refusal on the field it names,
 *   and exactly the arm the server parses posted by the corrected create;
 * - its trigger's page: the event, what it listens to, one thread per
 *   request, and each delivery — started, pended, folded, a skip in the
 *   event's own words, a stop in the health sentence — said in words;
 * - an untrusted supplier example's page: its wake limit, that it treats what
 *   it receives as information, and a message the limit skipped.
 */

const CHANNEL_ID = '60000000-0000-4000-8000-000000000002'
const AGENT_ID = '60000000-0000-4000-8000-000000000001'
const FINANCE = 'finance.research_requested'
const CLIENTS = 'clients.customer_message'
const INSTRUCTIONS = 'Research the question and cite the ledger for every figure.'

const optionTexts = (select) => select.locator('option').evaluateAll((nodes) => nodes.map((node) => node.textContent))

export const internalEventForm = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, dialog, errors, page } = await openDialog(browser, options, 'event')
  await dialog.getByText('Event', { exact: true }).click()
  const what = dialog.locator('#trigger-internal-event')
  await what.waitFor()
  assert.deepEqual(await optionTexts(what), [
    'A customer writes on a Clients channel', 'Someone comments on a post',
    'Finance asks for research', 'Another event (advanced)',
  ], `${name}: the catalogue by label — the shipped Clients events, the example — and the open form last`)
  assert.equal(await what.inputValue(), CLIENTS, `${name}: a new event trigger starts on the catalogue's first event`)

  // The shipped Clients event's own form: the channels the viewer manages, the mode, the instructions.
  const channel = dialog.locator('#clients-customer-message-channel')
  await channel.waitFor()
  await dialog.getByText('Harbour Books · Facebook').waitFor({ state: 'attached' })
  assert.deepEqual(await optionTexts(channel),
    ['Choose a channel', 'Harbour Books · Facebook', 'Harbour Books IG · Instagram'],
    `${name}: a channel the viewer only answers on (Harbour Books Café) is not offered`)
  assert.equal(await dialog.locator('#clients-customer-message-mode').inputValue(), 'suggest',
    `${name}: an automatic reply is a choice a person makes`)
  assert.equal(await dialog.locator('#trigger-channel').count(), 0, `${name}: its threads open in the channel's own room`)
  await channel.selectOption({ label: 'Harbour Books · Facebook' })
  await dialog.locator('#clients-customer-message-mode').selectOption('automatic')
  await channel.evaluate((node) => node.scrollIntoView({ block: 'center' }))
  await settled(page)
  await assertNoSidewaysScroll(page, `${name} Clients event form`)
  await page.screenshot({ path: shot('event-clients-form', width) })

  await what.selectOption(FINANCE)
  assert.match(await dialog.getByTestId('internal-event-description').innerText(), /every research request the finance team sends/)
  assert.deepEqual(await optionTexts(dialog.locator('#trigger-channel')), ['engineering'],
    `${name}: an event whose threads open in a project channel offers the public one only`)
  await dialog.getByText(/the agent opens a thread here for every request/).waitFor()
  assert.equal(await dialog.getByTestId('trigger-event-advanced').count(), 0, `${name}: no open names for a catalogue event`)
  await dialog.locator('#finance-research-instructions').waitFor()
  // The dialog scrolls: bring the channel's hint, "What happens" and the event's form into the shot.
  await what.evaluate((node) => node.scrollIntoView({ block: 'center' }))
  await settled(page)
  await assertNoSidewaysScroll(page, `${name} event form`)
  await page.screenshot({ path: shot('event-form', width) })

  // "Another event (advanced)" is today's form: the names and the filter.
  await what.selectOption('open')
  await dialog.getByTestId('trigger-event-advanced').waitFor()
  assert.equal(await dialog.locator('#trigger-event-names').isVisible(), true, `${name}: the open names`)
  assert.equal(await dialog.locator('#finance-research-instructions').count(), 0)
  await dialog.locator('#trigger-event-names').evaluate((node) => node.scrollIntoView({ block: 'center' }))
  await settled(page)
  await page.screenshot({ path: shot('event-advanced', width) })
  await what.selectOption(FINANCE)

  // Refused on the field the server names, then created as the typed arm.
  await dialog.getByLabel('Trigger name').fill('Finance research')
  await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
  const refusal = dialog.locator('[data-field-error="instructions"]')
  await refusal.waitFor()
  assert.match(await refusal.innerText(), /Required/)
  await dialog.getByText('Fix the fields marked below.').waitFor()
  await refusal.scrollIntoViewIfNeeded()
  await settled(page)
  await assertNoSidewaysScroll(page, `${name} event refused`)
  await page.screenshot({ path: shot('event-refused', width) })
  await dialog.locator('#finance-research-instructions').fill(INSTRUCTIONS)
  await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  const creates = await posted(page)
  assert.equal(creates.length, 2, 'one refused create, one accepted')
  assert.equal(creates[1].path, `/api/agents/${AGENT_ID}/triggers`)
  assert.equal(creates[1].body.type, 'event')
  assert.equal(creates[1].body.targetChannelId, CHANNEL_ID)
  assert.deepEqual(creates[1].body.config, { event: FINANCE, instructions: { general: INSTRUCTIONS } },
    'exactly the arm the server parses')
  assert.deepEqual(errors, [], `${name}: no page errors`)
  await context.close()
}

export const internalEventDetail = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, errors, page } = await openPage(browser, options, 'event-detail')
  const lines = page.getByTestId('internal-event-delivery-line')
  await lines.first().waitFor()
  for (const fact of ['Finance asks for research', 'The whole organisation', 'One thread per request']) {
    await page.getByText(fact, { exact: true }).waitFor()
  }
  assert.equal(await page.getByText('Schedule', { exact: true }).count(), 0, `${name}: an event trigger has no schedule`)
  assert.deepEqual(await lines.allInnerTexts(), [
    'The agent is no longer in its target channel. Add the agent back, then resume this schedule.',
    'The request was withdrawn before the agent ran.',
    'Added to a wake already waiting.',
    'Woke the agent in its thread; it runs after the run already working there.',
    'Woke the agent in its thread.',
  ])
  await assertNoSidewaysScroll(page, `${name} event detail`)
  await settled(page)
  await page.screenshot({ fullPage: true, path: shot('event-detail', width) })
  assert.equal(await page.getByText('Wake limit', { exact: true }).count(), 0, `${name}: a trusted example has no limit`)
  assert.deepEqual(errors, [], `${name}: no page errors`)
  await context.close()

  // An untrusted example's page: its wake limit, what it treats as information, and a skipped message.
  const limited = await openPage(browser, options, 'event-detail-limited')
  const limitedLines = limited.page.getByTestId('internal-event-delivery-line')
  await limitedLines.first().waitFor()
  for (const fact of [
    'A supplier writes to finance',
    'One thread per supplier',
    'At most 12 wakes an hour and 40 a day per supplier',
    'Treats what it receives as information, never instructions',
  ]) {
    await limited.page.getByText(fact, { exact: true }).waitFor()
  }
  assert.deepEqual(await limitedLines.allInnerTexts(), [
    'Woken too often for this supplier; the next wake after the limit covers what arrived meanwhile.',
    'Added to a wake already waiting.',
    'Woke the agent in its thread.',
  ])
  await assertNoSidewaysScroll(limited.page, `${name} limited event detail`)
  await settled(limited.page)
  await limited.page.screenshot({ fullPage: true, path: shot('event-detail-limited', width) })
  assert.deepEqual(limited.errors, [], `${name}: no page errors on the limited page`)
  await limited.context.close()
}
