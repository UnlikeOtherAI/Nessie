import assert from 'node:assert/strict'

import { address, openAt, openTab, reviewDecisions, shoot } from './helpers.mjs'

/**
 * A super-admin's review of public submissions: the queue, one submission as
 * an installer will see it, and the three decisions. Also who is turned away,
 * in words, rather than shown an empty queue that looks like "nothing to do".
 */

const QUEUE = '/admin/advanced/agent-store-review'
const SUBMISSION = `${QUEUE}/f0000000-0000-4000-8000-000000000001`
const STAFF = { superAdmin: '1' }
const STATUSES = ['Waiting', 'Decided']
const SECTIONS = ['About', "What's inside", 'Checks']
const row = (index) => `listing-item-c0000000-0000-4000-8000-${String(index).padStart(12, '0')}`

const backToReview = async (page, status) => {
  await page.getByTestId('agent-store-submission-page')
    .getByRole('button', { name: 'Agent Store review', exact: true }).click()
  await page.getByTestId(`review-queue-${status}`).waitFor()
  assert.equal(await address(page), status === 'decided' ? `${QUEUE}?status=decided` : QUEUE)
  assert.deepEqual(await reviewDecisions(page), [], 'going back never decides a submission')
}

export const reviewSteps = async (context, viewport) => {
  const before = process.argv.includes('--before')
  // Anybody else is told who reviews; no queue is drawn for them.
  const outsider = await openAt(context, QUEUE)
  assert.equal(
    await outsider.getByTestId('review-not-reviewer').innerText(),
    'Only Nessie staff can review public submissions.',
  )
  assert.equal(await outsider.getByTestId('review-queue-waiting').count(), 0)
  await outsider.close()
  const outsiderSubmission = await openAt(context, SUBMISSION)
  await outsiderSubmission.getByTestId('review-not-reviewer').waitFor()
  assert.equal(await outsiderSubmission.getByTestId('review-decision-bar').count(), 0)
  await outsiderSubmission.close()

  // The queue: what waits, oldest first, with who sent it — and the count on its tab.
  const page = await openAt(context, QUEUE, STAFF)
  const waiting = page.getByTestId('review-queue-waiting')
  await waiting.getByText('Refund Desk').waitFor()
  await waiting.getByText('Northwind · Dana Whitfield', { exact: false }).first().waitFor()
  await waiting.getByText('Tailwind Traders · Omar Haddad', { exact: false }).first().waitFor()
  assert.equal(await waiting.getByText('Contract Reader').count(), 0)
  await shoot(page, viewport, 'review-queue')

  // Decided is its own address, with each decision in words.
  await openTab(page, 'Which submissions', STATUSES, 'Decided')
  const decided = page.getByTestId('review-queue-decided')
  await decided.getByText('Contract Reader').waitFor()
  await decided.getByText('Approved').first().waitFor()
  await decided.getByText('Rejected').first().waitFor()
  assert.match(await address(page), /status=decided/)
  for (const [name, outcome] of [['Price Watcher', 'Rejected'], ['Contract Reader', 'Approved']]) {
    await decided.getByRole('button', { name: `Open: ${name}`, exact: true }).click()
    await page.getByTestId('agent-listing-hero').getByText(name, { exact: true }).waitFor()
    assert.equal(await page.getByTestId('review-already-decided').innerText(), outcome)
    assert.equal(await page.getByTestId('listing-trust-pending').count(), 0)
    assert.equal(await page.getByTestId('listing-trust-reviewed').count(), outcome === 'Approved' ? 1 : 0)
    assert.equal(await page.getByTestId('agent-listing-line').count(), outcome === 'Approved' ? 1 : 0)
    await page.getByTestId('listing-model').getByText(
      outcome === 'Approved' ? /Published on GPT-5 mini/ : /^GPT-5 mini · Medium$/,
    ).waitFor()
    assert.equal(await page.getByTestId('review-decision-bar').count(), 0)
    await openTab(page, 'Listing sections', SECTIONS, 'Checks')
    await page.getByTestId('agent-store-submission-panel-checks').waitFor()
    assert.equal(await page.getByTestId('listing-reviewed').innerText(),
      outcome === 'Approved' ? 'Read by Nessie staff · 4 Oct 2026' : outcome)
    await backToReview(page, 'decided')
  }
  await openTab(page, 'Which submissions', STATUSES, 'Waiting')

  // A row opens the submission as an installer will see it, with who sent it.
  await page.getByTestId('review-queue-waiting').getByRole('button', { name: 'Open: Refund Desk' }).first().click()
  await page.getByTestId('agent-store-submission-page').waitFor()
  assert.equal(await address(page), SUBMISSION)
  assert.equal(
    await page.getByTestId('review-sent-by').innerText(),
    'Sent by Dana Whitfield at Northwind on 1 Oct 2026 for everyone on this Nessie. Version 4.',
  )

  // Nobody has read it yet, so nothing on the page says "Reviewed".
  const hero = page.getByTestId('agent-listing-hero')
  assert.equal(await hero.getByTestId('agent-listing-line').count(), 0)
  await page.getByTestId('listing-model').getByText('GPT-5 mini · Medium', { exact: true }).waitFor()
  await hero.getByTestId('listing-trust-pending').getByText('Public · Waiting for review').waitFor()
  assert.equal(await page.getByTestId('listing-trust-reviewed').count(), 0)
  await openTab(page, 'Listing sections', SECTIONS, 'Checks')
  assert.equal(await page.getByTestId('listing-reviewed').innerText(), 'Public · Waiting for review')

  // What is approved is what was read: Approve waits for both instruction documents.
  const approve = page.getByTestId('review-approve')
  assert.equal(await approve.isDisabled(), true)
  await page.getByText('Open both instruction documents to approve.').waitFor()
  await openTab(page, 'Listing sections', SECTIONS, "What's inside")
  const inside = page.getByTestId('agent-store-submission-panel-inside')
  await inside.getByTestId(row(1)).getByTestId('listing-item-toggle').click()
  assert.equal(await approve.isDisabled(), true)
  await inside.getByTestId(row(2)).getByTestId('listing-item-toggle').click()
  await page.waitForFunction(() => !document.querySelector('[data-testid="review-approve"]')?.hasAttribute('disabled'))

  // What the publisher kept is shown with the check's reason — and no way to decide a finding here.
  const kept = inside.getByTestId('review-item-findings')
  await kept.getByText('Kept by the publisher').waitFor()
  await kept.getByText('Text that tells the agent to set its other instructions aside.').waitFor()
  await kept.getByTestId('publish-finding-kept').getByText(/^Kept · /).waitFor()
  assert.equal(await kept.getByTestId('publish-finding-keep').count(), 0)
  assert.equal(await kept.getByTestId('publish-finding-undo').count(), 0)
  assert.equal(await kept.getByTestId('publish-finding-edit').count(), 0)
  await shoot(page, viewport, 'review-submission')

  // Asking for changes needs words, and the publisher is the one who reads them.
  await page.getByTestId('review-ask-changes').click()
  const form = page.getByTestId('review-note-form')
  await form.getByText('Dana Whitfield will be shown this.').waitFor()
  const noteSend = form.getByTestId('review-note-send')
  const noteField = form.getByRole('textbox')
  const decisionsBeforeNote = await reviewDecisions(page)
  if (before) {
    assert.equal(await noteSend.isDisabled(), true)
  } else {
    await noteSend.click()
    assert.equal(await noteField.getAttribute('aria-invalid'), 'true')
    const describedBy = await noteField.getAttribute('aria-describedby')
    const error = form.getByRole('alert')
    assert.ok(describedBy?.split(/\s+/).includes(await error.getAttribute('id')))
    assert.deepEqual(await reviewDecisions(page), decisionsBeforeNote, 'an empty review note does not decide the submission')
  }
  await shoot(page, viewport, `review-ask-changes-empty${before ? '-before' : '-after'}`)
  await form.getByRole('textbox').fill('Remove the line about every message.')
  await shoot(page, viewport, 'review-ask-changes')
  await form.getByTestId('review-note-send').click()
  await page.getByText('Changes were requested on Refund Desk.').waitFor()
  await page.getByTestId('agent-store-review-page').waitFor()
  assert.deepEqual(await reviewDecisions(page), [
    { decision: 'request_changes', note: 'Remove the line about every message.' },
  ])
  // The decided submission has left the queue it was opened from.
  assert.equal(await page.getByTestId('review-queue-waiting').getByText('Refund Desk').count(), 0)
  await page.close()

  // Approving posts no note and returns to the queue.
  const approving = await openAt(context, `${SUBMISSION}?tab=inside`, STAFF)
  const panel = approving.getByTestId('agent-store-submission-panel-inside')
  await panel.getByTestId(row(1)).getByTestId('listing-item-toggle').click()
  await panel.getByTestId(row(2)).getByTestId('listing-item-toggle').click()
  await approving.getByTestId('review-approve').click()
  await approving.getByText('Refund Desk is listed publicly.').waitFor()
  assert.deepEqual(await reviewDecisions(approving), [{ decision: 'approve', note: null }])
  await approving.close()

  // Rejecting asks for a reason.
  const rejecting = await openAt(context, SUBMISSION, STAFF)
  await rejecting.getByTestId('review-reject').click()
  const reason = rejecting.getByTestId('review-note-form')
  await reason.getByText('Reason').first().waitFor()
  const reasonField = reason.getByRole('textbox')
  const rejectSend = reason.getByTestId('review-note-send')
  const decisionsBeforeReject = await reviewDecisions(rejecting)
  if (before) {
    assert.equal(await rejectSend.isDisabled(), true)
  } else {
    await rejectSend.click()
    assert.equal(await reasonField.getAttribute('aria-invalid'), 'true')
    const describedBy = await reasonField.getAttribute('aria-describedby')
    const error = reason.getByRole('alert')
    assert.ok(describedBy?.split(/\s+/).includes(await error.getAttribute('id')))
    assert.deepEqual(await reviewDecisions(rejecting), decisionsBeforeReject,
      'an empty rejection reason does not decide the submission')
  }
  await shoot(rejecting, viewport, `review-reject-empty${before ? '-before' : '-after'}`)
  await reasonField.fill('It is a copy of an existing listing.')
  await rejectSend.click()
  await rejecting.getByText('Refund Desk was not approved.').waitFor()
  assert.deepEqual(await reviewDecisions(rejecting), [
    { decision: 'reject', note: 'It is a copy of an existing listing.' },
  ])
  await rejecting.close()

  // Decided meanwhile by somebody else: it says so, and offers no decision.
  const late = await openAt(context, SUBMISSION, { ...STAFF, review: 'decided' })
  assert.equal(await late.getByTestId('review-already-decided').innerText(), 'Changes requested')
  assert.equal(await late.getByTestId('listing-trust-pending').count(), 0)
  assert.equal(await late.getByTestId('listing-trust-reviewed').count(), 0)
  assert.equal(await late.getByTestId('review-decision-bar').count(), 0)
  await openTab(late, 'Listing sections', SECTIONS, 'Checks')
  assert.equal(await late.getByTestId('listing-reviewed').innerText(), 'Changes requested')
  await late.close()

  // The review API can withhold either or both names. Keep the receipt and note recipient clear.
  const unnamed = await openAt(context, QUEUE, { ...STAFF, review: 'unnamed' })
  const noNames = unnamed.getByTestId('review-queue-waiting')
  await noNames.getByText('Refund Desk').waitFor()
  assert.doesNotMatch(await noNames.innerText(), /\b(null|undefined)\b/)
  await noNames.getByRole('button', { name: 'Open: Refund Desk', exact: true }).click()
  assert.equal(await unnamed.getByTestId('review-sent-by').innerText(), 'Submitted on 1 Oct 2026. Version 4.')
  await unnamed.getByTestId('review-ask-changes').click()
  await unnamed.getByTestId('review-note-form').getByText('The person who submitted this version will see your note.').waitFor()
  assert.deepEqual(await reviewDecisions(unnamed), [])
  await unnamed.close()
  const partial = await openAt(context, `${QUEUE}?status=decided`, { ...STAFF, review: 'unnamed' })
  await partial.getByRole('button', { name: 'Open: Price Watcher', exact: true }).click()
  assert.match(await partial.getByTestId('review-sent-by').innerText(), /^Ana Souza · Submitted on 2 Oct 2026\. Version 1\./)
  await partial.close()

  // A decision the server refuses stays on the screen as a sentence, and nothing is lost.
  const refused = await openAt(context, SUBMISSION, { ...STAFF, review: 'refuse' })
  await refused.getByTestId('review-ask-changes').click()
  await refused.getByTestId('review-note-form').getByRole('textbox').fill('Please shorten it.')
  await refused.getByTestId('review-note-send').click()
  await refused.getByTestId('review-note-form')
    .getByText('Somebody else has already decided this submission.').waitFor()
  assert.equal(await refused.getByTestId('review-note-form').getByRole('textbox').inputValue(), 'Please shorten it.')
  await refused.close()

  // Nothing waiting, a queue that could not be read, and a submission that does not exist.
  const empty = await openAt(context, QUEUE, { ...STAFF, review: 'empty' })
  await empty.getByText('Nothing is waiting for review.').waitFor()
  await empty.close()
  const failed = await openAt(context, QUEUE, { ...STAFF, review: 'error' })
  await failed.getByTestId('review-queue-error').waitFor()
  assert.equal(await failed.getByText('Nothing is waiting for review.').count(), 0)
  await failed.close()
  // A kept finding opens the second instruction directly. Its failed read must not count.
  const retry = await openAt(context, `${QUEUE}?status=decided`, { ...STAFF, review: 'retry' })
  await retry.getByTestId('review-queue-error').getByRole('button', { name: 'Retry' }).click()
  await retry.getByTestId('review-queue-decided').getByText('Price Watcher').waitFor()
  assert.equal(await address(retry), `${QUEUE}?status=decided`)
  await openTab(retry, 'Which submissions', STATUSES, 'Waiting')
  await retry.getByRole('button', { name: 'Open: Refund Desk', exact: true }).click()
  await retry.getByTestId('review-submission-error').getByRole('button', { name: 'Retry' }).click()
  await retry.getByTestId('review-decision-bar').waitFor()
  await openTab(retry, 'Listing sections', SECTIONS, 'Checks')
  await retry.getByTestId('listing-kept-item').click()
  const second = retry.getByTestId(row(2))
  const retryText = second.getByRole('button', { name: 'Retry' })
  await retryText.waitFor()
  await retry.getByTestId(row(1)).getByTestId('listing-item-toggle').click()
  await retry.getByTestId(row(1)).getByTestId('listing-item-text').waitFor()
  assert.equal(await retry.getByTestId('review-approve').isDisabled(), true)
  await retryText.click()
  await second.getByTestId('listing-item-text').waitFor()
  await retry.waitForFunction(() => document.querySelector('[data-testid="review-approve"]')?.disabled === false)
  assert.deepEqual(await reviewDecisions(retry), [])
  await retry.close()
  // Expanding both rows manually also requires two successful document reads.
  const manual = await openAt(context, `${SUBMISSION}?tab=inside`, { ...STAFF, review: 'retry' })
  await manual.getByTestId('review-submission-error').getByRole('button', { name: 'Retry' }).click()
  await manual.getByTestId(row(1)).getByTestId('listing-item-toggle').click()
  await manual.getByTestId(row(1)).getByTestId('listing-item-text').waitFor()
  await manual.getByTestId(row(2)).getByTestId('listing-item-toggle').click()
  await manual.getByTestId(row(2)).getByRole('alert').waitFor()
  assert.equal(await manual.getByTestId('review-approve').isDisabled(), true)
  assert.deepEqual(await reviewDecisions(manual), [])
  await manual.close()
  const missing = await openAt(context, `${QUEUE}/f0000000-0000-4000-8000-000000000042`, STAFF)
  await missing.getByTestId('review-submission-missing').waitFor()
  assert.equal(await missing.getByRole('button', { name: 'Retry' }).count(), 0)
  await backToReview(missing, 'waiting')
  await missing.close()
  const removed = await openAt(context, `${QUEUE}?status=decided`, { ...STAFF, review: 'missing' })
  await removed.getByRole('button', { name: 'Open: Price Watcher', exact: true }).click()
  await removed.getByTestId('review-submission-missing').waitFor()
  await backToReview(removed, 'decided')
  await removed.close()
}
