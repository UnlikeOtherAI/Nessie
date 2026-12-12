import assert from 'node:assert/strict'

import { assertNoSidewaysScroll, openDialog, posted, settled, shot } from './helpers.mjs'

/**
 * The comment agent's form in the Triggers editor
 * (docs/plans/2026-09-28-comms/event-triggers.md §8), over the channels
 * `social-comments.tsx` stubs:
 *
 * - "Someone comments on a post" under "What happens", with what it does;
 * - the channels the viewer may put an agent on, a Page whose connection
 *   allows comments offered, its Instagram account connected without them
 *   shown but not choosable and naming the reconnect it needs, and no channel
 *   field of the project's, since the threads open in the channel's own room;
 * - suggest chosen by default and said in words, the automatic mode's words;
 * - a create naming no channel refused on the channel field, and exactly the
 *   arm the server parses posted by the corrected create.
 */

const AGENT_ID = '60000000-0000-4000-8000-000000000001'
const FACEBOOK = '60000000-0000-4000-8000-000000000071'
const INSTAGRAM = '60000000-0000-4000-8000-000000000072'
const COMMENTS = 'social.page_comment'
const INSTRUCTIONS = 'Odpovídej česky, stručně a přátelsky.'

export const socialCommentForm = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, dialog, errors, page } = await openDialog(browser, options, 'event')
  await dialog.getByText('Event', { exact: true }).click()
  const what = dialog.locator('#trigger-internal-event')
  await what.waitFor()
  await what.selectOption(COMMENTS)
  const channel = dialog.locator('#social-comment-channel')
  await channel.waitFor()
  assert.match(await dialog.getByTestId('internal-event-description').innerText(), /every new public comment/)
  await dialog.getByText('Harbour Books · Facebook', { exact: true }).waitFor({ state: 'attached' })
  assert.deepEqual(await channel.locator('option').evaluateAll((nodes) => nodes.map((node) => [node.value, node.disabled])),
    [['', false], [FACEBOOK, false], [INSTAGRAM, true]], `${name}: the channels the viewer may put an agent on`)
  assert.equal(await channel.locator(`option[value="${INSTAGRAM}"]`).innerText(),
    'Harbour Books IG · Instagram (reconnect to allow comments)')
  assert.equal(await dialog.locator('#trigger-channel').count(), 0, `${name}: the threads open in the channel's own room`)
  assert.equal(await dialog.locator('#social-comment-mode').inputValue(), 'suggest', `${name}: suggest by default`)
  await dialog.getByText('A person approves every public reply and hide on its card in the post’s thread.').waitFor()
  await what.evaluate((node) => node.scrollIntoView({ block: 'center' }))
  await settled(page)
  await assertNoSidewaysScroll(page, `${name} comment form`)
  await page.screenshot({ path: shot('comment-form', width) })

  // Created with no channel: refused on the channel field, as the server refuses it.
  await dialog.getByLabel('Trigger name').fill('Answer comments')
  await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
  const refusal = dialog.locator('[data-field-error="endpointId"]')
  await refusal.waitFor()
  assert.match(await refusal.innerText(), /Required/)
  await channel.evaluate((node) => node.scrollIntoView({ block: 'center' }))
  await settled(page)
  await assertNoSidewaysScroll(page, `${name} comment refused`)
  await page.screenshot({ path: shot('comment-refused', width) })

  await channel.selectOption(FACEBOOK)
  await dialog.locator('#social-comment-mode').selectOption('automatic')
  await dialog.getByText('The agent replies and hides on its own while whoever set it up still manages the channel.').waitFor()
  await dialog.locator('#social-comment-instructions').fill(INSTRUCTIONS)
  await channel.evaluate((node) => node.scrollIntoView({ block: 'start' }))
  await settled(page)
  await assertNoSidewaysScroll(page, `${name} comment automatic`)
  await page.screenshot({ path: shot('comment-automatic', width) })
  await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  const creates = await posted(page)
  assert.equal(creates.length, 2, 'one refused create, one accepted')
  assert.equal(creates[1].path, `/api/v1/workflows/agents/${AGENT_ID}/triggers`)
  assert.equal(creates[1].body.type, 'event')
  assert.equal(creates[1].body.targetChannelId, undefined, 'no channel is posted for an event with a room of its own')
  assert.deepEqual(creates[1].body.config, {
    event: COMMENTS, endpointId: FACEBOOK, mode: 'automatic', instructions: { general: INSTRUCTIONS },
  }, 'exactly the arm the server parses')
  assert.deepEqual(errors, [], `${name}: no page errors`)
  await context.close()
}
