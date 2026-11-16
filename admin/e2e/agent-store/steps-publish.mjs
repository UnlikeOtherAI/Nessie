import assert from 'node:assert/strict'

import {
  address,
  calls,
  headerAction,
  leftTo,
  openAt,
  pressHeaderAction,
  publishState,
  shoot,
} from './helpers.mjs'

/**
 * Publishing an agent: choosing what travels, the prepared copy with the gate
 * in words, fixing and deciding findings, and the press that lists it or sends
 * it for review. The stub server runs the contract's own gate function, so the
 * screen is held to the rule the service will enforce.
 */

const AGENT = 'd0000000-0000-4000-8000-000000000001'
const VERSION = 'e0000000-0000-4000-8000-000000000001'
const AT = `/admin/agents/${AGENT}/publish`
const item = (index) => `c0000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const writesOf = async (page, method, suffix) =>
  (await calls(page)).filter((call) => call.method === method && call.path.endsWith(suffix))

/** Opens one item: on a phone the list is the screen and a row opens under itself. */
const openItem = async (page, index) => {
  const row = page.getByTestId(`publish-item-${item(index)}`)
  const selected = await row.getByTestId('publish-item-select').getAttribute('aria-current')
  if (selected !== 'true') await row.getByTestId('publish-item-select').click()
  await page.getByTestId('publish-item-panel').waitFor()
}

const chooseStep = async (context, viewport) => {
  const page = await openAt(context, AT, { publish: 'fresh' })
  const step = page.getByTestId('publish-step-choose')
  await step.waitFor()
  await page.getByRole('heading', { name: 'Publish Refund Desk' }).waitFor()

  // An audience this person may not publish to stays on screen, and says who can.
  const audience = page.getByTestId('publish-audience')
  assert.equal(await audience.getByRole('radio', { name: /Public/ }).isDisabled(), true)
  await audience.getByText('An owner or admin of Northwind can publish publicly.').waitFor()
  assert.equal(await audience.getByRole('radio', { name: /Your team/ }).isChecked(), true)
  assert.equal(await page.getByTestId('publish-show-publisher').count(), 0)

  // What is ticked when the screen opens, and what cannot be ticked — with the reason.
  assert.match(await page.getByTestId('publish-group-documents-count').innerText(), /1 of 4/)
  assert.match(await page.getByTestId('publish-group-learned-count').innerText(), /4 of 4/)
  assert.match(await page.getByTestId('publish-group-schedules-count').innerText(), /1 of 2/)
  await page.getByTestId('publish-group-documents-fold').click()
  const privateRow = page.getByTestId(`publish-group-documents-row-${item(20)}`)
  assert.equal(await privateRow.getByRole('checkbox').isDisabled(), true)
  await privateRow.getByText('Learned from a private conversation').waitFor()
  await page.getByTestId(`publish-group-documents-row-${item(21)}`)
    .getByText('A file — only text can be shared').waitFor()
  await page.getByTestId('publish-group-schedules-fold').click()
  await page.getByTestId(`publish-group-schedules-row-${item(14)}`)
    .getByText('Tied to something that only exists here').waitFor()
  // A schedule's timing is said in words, never as its expression.
  const sweep = await page.getByTestId(`publish-group-schedules-row-${item(13)}`).innerText()
  assert.match(sweep, /08:00/)
  assert.equal(sweep.includes('* *'), false)
  assert.equal(
    await page.getByTestId('publish-sharing').innerText(),
    'Sharing 2 instruction documents, 1 document, 4 things it learned, 1 checklist, 1 schedule.',
  )
  assert.equal(
    await page.getByTestId('publish-staying').innerText(),
    'Staying here: 12 facts and preferences, 2 private documents, 3 files, '
      + 'every conversation and everything it can reach.',
  )
  // Ticking a knowledge document is the publisher's own decision, and the sentence follows.
  await page.getByTestId(`publish-group-documents-row-${item(5)}`).getByRole('checkbox').check()
  assert.match(await page.getByTestId('publish-sharing').innerText(), /2 documents/)
  await shoot(page, viewport, 'publish-choose')

  // An incomplete form says what is missing and posts nothing.
  await pressHeaderAction(page, 'Prepare for publishing')
  assert.equal(await page.getByTestId('publish-listing-fields').getByText('Required', { exact: true }).count(), 2)
  assert.equal((await writesOf(page, 'POST', '/store/versions')).length, 0)
  await shoot(page, viewport, 'publish-required-field-errors')
  await page.getByLabel('Summary').fill('Handles refund requests end to end.')
  await page.getByLabel('Description').fill('Answers refund requests and hands over when the rules say so.')

  // A picture travels only with its publisher's word about what it shows.
  const picture = page.getByTestId('publish-group-picture')
  await picture.getByRole('checkbox', { name: 'Use its picture' }).check()
  await pressHeaderAction(page, 'Prepare for publishing')
  await picture.getByText('Required', { exact: true }).waitFor()
  assert.equal((await writesOf(page, 'POST', '/store/versions')).length, 0)
  await picture.getByRole('checkbox', { name: 'It shows no person and no company mark' }).check()
  await pressHeaderAction(page, 'Prepare for publishing')

  // The body names what was chosen; instructions always travel and are not named.
  await page.getByTestId('publish-step-review').waitFor()
  const [draft] = (await publishState(page)).drafts
  assert.equal(draft.audience, 'team')
  assert.equal(draft.showPublisher, false)
  assert.deepEqual(draft.listing, {
    category: 'support',
    changeNote: null,
    description: 'Answers refund requests and hands over when the rules say so.',
    name: 'Refund Desk',
    role: 'Support specialist',
    summary: 'Handles refund requests end to end.',
  })
  assert.deepEqual(draft.selection, {
    checklistIds: [item(12)],
    documentIds: [item(3), item(5)],
    memoryIds: [item(6), item(7), item(9), item(10)],
    picture: true,
    pictureAffirmed: true,
    scheduleIds: [item(13)],
  })

  // Preparing is the server's state, shown as it advances; nothing can be published meanwhile.
  await page.getByTestId('publish-strip-preparing').waitFor()
  assert.equal(await (await headerAction(page, 'Publish to your team')).isDisabled(), true)
  await page.keyboard.press('Escape')
  await shoot(page, viewport, 'publish-preparing')
  await page.getByTestId('publish-strip').waitFor({ timeout: 20_000 })
  await page.close()

  // From the second version on, the listing says what changed.
  const next = await openAt(context, AT, { publish: 'fresh-v4' })
  await next.getByTestId('publish-step-choose').waitFor()
  await next.getByLabel('Summary').fill('Handles refund requests end to end.')
  await next.getByLabel('Description').fill('Answers refund requests.')
  await pressHeaderAction(next, 'Prepare for publishing')
  await next.getByTestId('publish-listing-fields').getByText('Required', { exact: true }).waitFor()
  assert.equal((await writesOf(next, 'POST', '/store/versions')).length, 0)
  await next.close()

  // An agent that cannot be published says why instead of offering the form.
  const refused = await openAt(context, AT, { publish: 'not-publishable' })
  // The page body is held hidden until its first reads answer, so wait for the words, not the box.
  await refused.getByTestId('publish-not-publishable')
    .getByText('An agent that runs on a model on your own computer cannot be published.', { exact: true }).waitFor()
  await refused.close()
}

const reviewStep = async (context, viewport) => {
  const desktop = viewport.name === 'desktop'
  const page = await openAt(context, AT, { publish: 'draft' })
  await page.getByTestId('publish-step-review').waitFor()
  const strip = page.getByTestId('publish-strip')
  const summary = page.getByTestId('publish-strip-summary')

  // The gate in words: every number is the server's.
  assert.equal(await strip.getAttribute('data-gate-ready'), 'false')
  assert.equal(
    await summary.innerText(),
    '6 items · 12 names, numbers and links removed · 1 to fix · 2 to decide',
  )
  assert.equal(await page.getByTestId('publish-strip-reason').innerText(), 'First: fix 1 finding, decide 2 findings.')
  assert.equal(await (await headerAction(page, 'Publish to your team')).isDisabled(), true)
  await page.keyboard.press('Escape')

  // Rows carry their state; the one with something to fix is first in its group and opens first.
  assert.equal(await page.getByTestId(`publish-item-${item(3)}`).getAttribute('data-mark'), 'fix')
  assert.equal(await page.getByTestId(`publish-item-${item(1)}`).getAttribute('data-mark'), 'decide')
  assert.equal(await page.getByTestId(`publish-item-${item(2)}`).getAttribute('data-mark'), 'clean')
  if (desktop) {
    await page.getByTestId('publish-item-panel').getByRole('heading', { name: 'Handle a refund' }).waitFor()
  } else {
    // One column opens nothing by itself — the list is the screen.
    assert.equal(await page.getByTestId('publish-item-panel').count(), 0)
  }
  await openItem(page, 3)
  const panel = page.getByTestId('publish-item-panel')
  const findings = panel.getByTestId('publish-findings')
  const link = findings.locator('[data-detector="link.external"]')
  const name = findings.locator('[data-detector="private.identifier"]')
  assert.equal(await link.getAttribute('data-requirement'), 'fix')
  await link.getByText('A link or address that points outside Nessie.').waitFor()
  assert.equal(await name.getAttribute('data-requirement'), 'decide')
  await name.getByText('A name from your organisation: “Marek Novák”.').waitFor()
  await shoot(page, viewport, 'publish-review')

  // What the preparation changed, beside the original — the publisher's eyes only.
  await panel.getByRole('radio', { name: 'What changed' }).click()
  const diff = panel.getByTestId('publish-diff')
  await diff.getByText('Only you can see the original.').waitFor()
  await diff.locator('[data-diff="removed"]', { hasText: 'Find the Northwind order.' }).waitFor()
  await diff.locator('[data-diff="added"]', { hasText: 'Find the order.' }).waitFor()
  assert.match(await address(page), /show=changes/)
  await shoot(page, viewport, 'publish-diff')
  await panel.getByRole('radio', { name: 'To be published' }).click()

  // Fixing is editing the text: it saves as it is typed, the item is checked again and the finding is gone.
  await link.getByTestId('publish-finding-edit').click()
  const editor = panel.getByTestId('publish-item-editor').getByRole('textbox')
  const text = await editor.inputValue()
  assert.equal(await panel.getByTestId('publish-item-save').count(), 0, 'the draft text has no Save')
  await editor.fill(text.replace('\n4. Follow https://wiki.northwind.example/refunds.', ''))
  await panel.getByTestId('publish-item-done').click()
  for (let waited = 0; (await writesOf(page, 'PATCH', `/items/${item(3)}`)).length === 0 && waited < 5_000; waited += 50) {
    await page.waitForTimeout(50)
  }
  const edits = await writesOf(page, 'PATCH', `/items/${item(3)}`)
  assert.equal(edits.length, 1)
  assert.deepEqual(Object.keys(edits[0].body), ['preparedText'])
  assert.equal(edits[0].body.preparedText.includes('https://'), false)
  await page.waitForFunction(
    () => document.querySelector('[data-testid="publish-strip-summary"]')?.textContent?.includes('2 to decide')
      && !document.querySelector('[data-testid="publish-strip-summary"]')?.textContent?.includes('to fix'),
  )
  await panel.getByText('You edited this text.').waitFor()
  assert.equal(await findings.locator('[data-detector="link.external"]').count(), 0)

  // Deciding is reading the passage first; the decision is offered only then.
  const keep = name.getByTestId('publish-finding-keep')
  assert.equal(await keep.isDisabled(), true)
  await name.getByText('Open the passage first.').waitFor()
  await name.getByTestId('publish-finding-passage-toggle').click()
  assert.match(await name.getByTestId('publish-finding-passage').innerText(), /Ask Marek Novák/)
  await keep.click()
  await name.getByTestId('publish-finding-kept').getByText(/Kept by you/).waitFor()
  assert.deepEqual((await writesOf(page, 'PUT', '/decision')).at(-1).body, { keep: true })
  // A decision can be taken back, and then the finding is open again.
  await name.getByTestId('publish-finding-undo').click()
  await name.getByTestId('publish-finding-keep').waitFor()
  assert.deepEqual((await writesOf(page, 'PUT', '/decision')).at(-1).body, { keep: false })
  assert.equal(await page.getByTestId(`publish-item-${item(3)}`).getAttribute('data-mark'), 'decide')
  await name.getByTestId('publish-finding-passage-toggle').click()
  await name.getByTestId('publish-finding-keep').click()
  await name.getByTestId('publish-finding-kept').waitFor()

  // A model's reason is shown as text behind a fold; an instruction document cannot be left out.
  await openItem(page, 1)
  const concealment = page.getByTestId('publish-findings').locator('[data-detector="intent.concealment"]')
  await concealment.getByTestId('publish-finding-reason-toggle').click()
  assert.equal(
    await concealment.getByTestId('publish-finding-reason').innerText(),
    'The text tells the agent to hide a step of its own process from the person it serves.',
  )
  assert.equal(await page.getByTestId('publish-item-panel').getByTestId('publish-item-include').count(), 0)
  await concealment.getByTestId('publish-finding-passage-toggle').click()
  await concealment.getByTestId('publish-finding-keep').click()
  await page.waitForFunction(
    () => document.querySelector('[data-testid="publish-strip"]')?.getAttribute('data-gate-ready') === 'true',
  )
  assert.match(await summary.innerText(), /Ready to publish to your team\.$/)
  assert.equal(await page.getByTestId('publish-strip-reason').count(), 0)
  await shoot(page, viewport, 'publish-ready')

  // A wider audience asks more: what could be kept for a team must be fixed for an organisation.
  await page.getByTestId('publish-audience-select').selectOption('organization')
  await page.waitForFunction(
    () => document.querySelector('[data-testid="publish-strip"]')?.getAttribute('data-gate-ready') === 'false',
  )
  assert.match(await summary.innerText(), /2 to fix$/)
  assert.deepEqual((await writesOf(page, 'PATCH', `/versions/${VERSION}`)).at(-1).body, { audience: 'organization' })
  assert.equal(await (await headerAction(page, 'Publish to your organisation')).isDisabled(), true)
  await page.keyboard.press('Escape')
  await page.getByTestId('publish-audience-select').selectOption('team')
  await page.waitForFunction(
    () => document.querySelector('[data-testid="publish-strip"]')?.getAttribute('data-gate-ready') === 'true',
  )

  // Publishing to a team lists it at once and lands on the listing's Manage tab.
  await pressHeaderAction(page, 'Publish to your team')
  await page.getByText('Refund Desk is listed.').waitFor()
  await page.waitForFunction(
    () => window.__agentStoreRouter.state.location.pathname === '/admin/agent-store/refund-desk',
  )
  assert.equal(await address(page), '/admin/agent-store/refund-desk?tab=manage')
  assert.equal((await publishState(page)).status, 'published')
  await page.close()
}

const publicRoute = async (context, viewport) => {
  // An owner sending a version to everyone: it is read by staff before it is listed.
  const page = await openAt(context, AT, { audience: 'global', publish: 'draft', role: 'owner' })
  await page.getByTestId('publish-step-review').waitFor()
  assert.equal(await (await headerAction(page, 'Send for review')).isDisabled(), true)
  await page.keyboard.press('Escape')
  // For the public a name must go: leaving the item out is the other way to fix it.
  await openItem(page, 3)
  const panel = page.getByTestId('publish-item-panel')
  await panel.getByTestId('publish-findings').locator('[data-detector="private.identifier"]')
    .getByTestId('publish-finding-exclude').click()
  await page.waitForFunction((id) =>
    document.querySelector(`[data-testid="publish-item-${id}"]`)?.getAttribute('data-mark') === 'excluded', item(3))
  await page.getByTestId('publish-item-panel').getByTestId('publish-item-excluded').waitFor()
  assert.deepEqual((await writesOf(page, 'PATCH', `/items/${item(3)}`)).at(-1).body, { included: false })
  // Left out is not gone: it can be put back, and its findings come back with it.
  const include = page.getByTestId('publish-item-panel').getByTestId('publish-item-include')
  assert.equal(await include.innerText(), 'Put it back')
  await include.click()
  await page.waitForFunction((id) =>
    document.querySelector(`[data-testid="publish-item-${id}"]`)?.getAttribute('data-mark') === 'fix', item(3))
  assert.deepEqual((await writesOf(page, 'PATCH', `/items/${item(3)}`)).at(-1).body, { included: true })
  await page.getByTestId('publish-item-panel').getByTestId('publish-item-include').click()
  await page.waitForFunction((id) =>
    document.querySelector(`[data-testid="publish-item-${id}"]`)?.getAttribute('data-mark') === 'excluded', item(3))
  await openItem(page, 1)
  const concealment = page.getByTestId('publish-findings').locator('[data-detector="intent.concealment"]')
  await concealment.getByTestId('publish-finding-passage-toggle').click()
  await concealment.getByTestId('publish-finding-keep').click()
  await page.waitForFunction(
    () => document.querySelector('[data-testid="publish-strip"]')?.getAttribute('data-gate-ready') === 'true',
  )
  assert.match(await page.getByTestId('publish-strip-summary').innerText(), /Ready to send for review\.$/)
  await pressHeaderAction(page, 'Send for review')
  await page.getByText('Refund Desk was sent for review.').waitFor()

  // Sent: when, the way to what was sent, and the one way back.
  const waiting = page.getByTestId('publish-waiting')
  await waiting.waitFor()
  await waiting.getByText(/^Sent for review on /).waitFor()
  assert.equal(
    await waiting.getByTestId('publish-waiting-open').getAttribute('href'),
    '/admin/agent-store/refund-desk?tab=manage',
  )
  await shoot(page, viewport, 'publish-waiting')
  await waiting.getByTestId('publish-take-back').click()
  await page.getByTestId('publish-step-review').waitFor()
  assert.equal((await writesOf(page, 'POST', '/take-back')).length, 1)
  await page.close()

  // Sent back: the reviewer's own words lead, and the original is no longer kept.
  const returned = await openAt(context, AT, { publish: 'returned', role: 'owner' })
  await returned.getByTestId('publish-step-review').waitFor()
  await returned.getByTestId('publish-review-note')
    .getByText('Remove the line about hiding the review from the customer.').waitFor()
  await openItem(returned, 1)
  const returnedPanel = returned.getByTestId('publish-item-panel')
  await returnedPanel.getByTestId('publish-item-text').waitFor()
  assert.equal(await returnedPanel.getByRole('radio', { name: 'What changed' }).count(), 0)
  assert.equal(await returnedPanel.getByTestId('publish-item-restart').count(), 0)
  await shoot(returned, viewport, 'publish-returned')
  await returned.close()

  // A preparation that failed says why and offers the one thing to do.
  const failed = await openAt(context, AT, { publish: 'failed' })
  const strip = failed.getByTestId('publish-strip-failed')
  await strip.getByText('It could not be prepared. The model that prepares listings did not answer.').waitFor()
  assert.equal(await failed.getByTestId('publish-items').count(), 0)
  await strip.getByTestId('publish-prepare-again').click()
  await failed.getByTestId('publish-strip-preparing').waitFor()
  assert.equal((await writesOf(failed, 'POST', '/prepare')).length, 1)
  await failed.close()

  // Discarding deletes the prepared copy and goes back to the agent.
  const discard = await openAt(context, AT, { publish: 'draft' })
  await discard.getByTestId('publish-step-review').waitFor()
  await pressHeaderAction(discard, 'Discard')
  const confirm = discard.getByRole('dialog')
  await confirm.getByText('The prepared copy is deleted. The agent itself is not touched.').waitFor()
  await confirm.getByRole('button', { name: 'Discard draft' }).click()
  await discard.getByTestId('left-to').waitFor()
  assert.equal(await leftTo(discard), `/admin/agents/${AGENT}`)
  assert.equal((await writesOf(discard, 'DELETE', `/versions/${VERSION}`)).length, 1)
  await discard.close()

  // "Change what is shared" throws the copy away and stays: step 1 is what shows.
  const change = await openAt(context, AT, { publish: 'draft' })
  await change.getByTestId('publish-step-review').waitFor()
  await pressHeaderAction(change, 'Change what is shared')
  await change.getByRole('dialog').getByRole('button', { name: 'Start again' }).click()
  await change.getByTestId('publish-step-choose').waitFor()
  await change.close()
}

export const publishSteps = async (context, viewport) => {
  await chooseStep(context, viewport)
  await reviewStep(context, viewport)
  await publicRoute(context, viewport)
}
