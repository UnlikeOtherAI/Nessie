import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { inspectedControl } from './observation-turn.mjs'

const currentControl = (input, name) => {
  const inventory = JSON.parse(input.page.text.split('\n\nPage:\n')[0].slice('Controls:\n'.length))
  const target = inventory.controls.find((control) => control.name === name || control.name === `${name} *`)
  assert.ok(target, `Missing visible control ${name} on ${input.page.routeTemplate}`)
  return target.ref
}

/** The production roster and invite dialog, reached by ordinary observed navigation. */
export const verifyInviteJourney = async ({ page, frame, send, queue, requests, directory, width }) => {
  const first = requests.length
  const goal = 'Invite a colleague by email. I will give you the address when the form is open.'
  await send(goal, [
    (input) => ({ reply: '', action: { name: 'page_click', arguments: {
      ref: currentControl(input, 'Open admin'),
    } } }),
    async (input) => {
      assert.equal(input.page.routeTemplate, '/admin')
      assert.equal(input.messages.some((message) => message.content === goal), true)
      await page.screenshot({ path: resolve(directory, `invite-admin-${width}.png`),
        animations: 'allow', caret: 'initial' })
      return { reply: '', action: { name: 'page_click', arguments: {
        ref: currentControl(input, 'Open People'),
      } } }
    },
    async (input) => {
      assert.equal(input.page.routeTemplate, '/admin/people')
      await page.getByRole('button', { name: 'Invite people', exact: true }).waitFor()
      await page.screenshot({ path: resolve(directory, `invite-people-${width}.png`),
        animations: 'allow', caret: 'initial' })
      return { reply: '', action: { name: 'page_inspect', arguments: {} } }
    },
    (input) => ({ reply: '', action: { name: 'page_click', arguments: {
      ref: inspectedControl(input, 'Invite people'),
    } } }),
    async (input) => {
      await page.screenshot({ path: resolve(directory, `invite-choices-${width}.png`),
        animations: 'allow', caret: 'initial' })
      return { reply: '', action: { name: 'page_click', arguments: {
        ref: currentControl(input, 'Invite by email'),
      } } }
    },
    (input) => {
      assert.equal(input.page.routeTemplate, '/admin/people')
      assert.ok(currentControl(input, 'Email'))
      return { reply: 'The email form is open. What address should I use?', turnState: 'needs_input' }
    },
  ])
  await frame.getByText('The email form is open. What address should I use?', { exact: true }).waitFor()
    .catch((error) => { throw new Error(JSON.stringify({ route: new URL(page.url()).pathname,
      rounds: requests.slice(first).map((request) => ({ route: request.page.routeTemplate,
        result: request.result?.name, status: request.result?.status, error: request.result?.error })),
      queued: queue.length }), { cause: error }) })
  assert.equal(requests.length - first, 6)
  assert.equal(await frame.getByRole('textbox', { name: 'Message', exact: true }).isVisible(), true)
  assert.equal(await page.getByRole('tablist', { name: 'Help and assistant', exact: true }).count(), 0)
  await page.getByRole('textbox', { name: 'Email', exact: true }).waitFor()
  await page.screenshot({ path: resolve(directory, `invite-email-form-${width}.png`), animations: 'disabled' })

  const email = 'colleague@example.test'
  const followUp = `Use ${email} and send the invitation.`
  const second = requests.length
  await send(followUp, [
    (input) => {
      assert.equal(input.messages.some((message) => message.content === goal), true,
        'The earlier human request must remain available for a follow-up')
      assert.equal(input.messages.at(-1).content, followUp)
      return { reply: '', action: { name: 'page_fill', arguments: {
        fields: [{ ref: currentControl(input, 'Email'), value: email }],
      } } }
    },
    (input) => {
      assert.equal(input.result?.status, 'dispatched')
      return { reply: '', action: { name: 'page_click', arguments: {
        ref: currentControl(input, 'Send invitation'),
      } } }
    },
    (input) => {
      assert.equal(input.result, undefined, 'Closing the dialog retires its click result')
      assert.ok(input.page.text.includes('Invitation sent'), 'The current page must confirm the invitation')
      return { reply: 'The invitation was sent to the address you gave me.', turnState: 'complete' }
    },
  ])
  await frame.getByText('The invitation was sent to the address you gave me.', { exact: true }).waitFor()
  assert.equal(requests.length - second, 3)
  const invited = await page.evaluate(() => window.__siteAgentInviteFixture.invited)
  assert.deepEqual(invited.map((entry) => entry.email), [email])
  assert.equal(await frame.getByText(goal, { exact: true }).isVisible(), true)
  assert.equal(await frame.getByText(followUp, { exact: true }).isVisible(), true)
  assert.equal(await frame.getByRole('textbox', { name: 'Message', exact: true }).isVisible(), true)
  await page.screenshot({ path: resolve(directory, `invite-sent-${width}.png`), animations: 'disabled' })
  await page.goBack()
  await page.getByRole('heading', { name: 'Admin', exact: true }).waitFor()
  await page.goBack()
  await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
  const unrelated = 'What controls are on this page?'
  await send(unrelated, [(input) => {
    assert.deepEqual(input.messages, [{ role: 'user', content: unrelated }],
      'a completed invitation must not re-enter model context after navigation')
    return { reply: 'I can see the current page controls.', turnState: 'complete' }
  }])
  await frame.getByText('I can see the current page controls.', { exact: true }).waitFor()
  assert.deepEqual((await page.evaluate(() => window.__siteAgentInviteFixture.invited)).map((entry) => entry.email),
    [email], 'a later task must not send the invitation again')
}
