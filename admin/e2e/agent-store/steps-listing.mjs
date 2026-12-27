import assert from 'node:assert/strict'

import { address, calls, leftTo, openAt, shoot } from './helpers.mjs'

const LISTING = '/admin/agent-store/refund-desk'

/**
 * A listing's page: each viewer's control, About's three sections with an app
 * in each state, What's inside as exact text, what Checks says for a public
 * and for a team listing, Versions, and Manage in each state.
 */
export const listingSteps = async (context, viewport) => {
  const before = process.argv.includes('--before')
  for (const failRead of ['items', 'text']) {
    const retry = await openAt(context, LISTING + '?tab=inside', { failRead })
    const first = retry.getByTestId('listing-group-instructions').locator('li').first()
    if (failRead === 'text') await first.getByTestId('listing-item-toggle').click()
    await retry.getByRole('alert').getByRole('button', { name: 'Retry' }).click()
    if (failRead === 'items') await first.getByTestId('listing-item-toggle').click()
    assert.match(await first.getByTestId('listing-item-text').innerText(), /^# Refund Desk/)
    const reads = await retry.evaluate(() => window.__agentStore.storeReads)
    assert.equal(reads.length, 3)
    assert.equal(reads[1], failRead === 'items' ? reads[0] : reads[2])
    assert.notEqual(reads[0], reads[2])
    assert.deepEqual(await calls(retry), [])
    await retry.close()
  }
  // Open a second listing from Browse. Its contents must belong to that slug.
  const teamStore = await openAt(context, '/admin/agent-store?audience=team')
  await teamStore.getByRole('tab', { name: 'Browse', exact: true }).waitFor()
  await teamStore.getByTestId('agent-listing-card-release-notes-writer').getByRole('link', {
    name: 'Release Notes Writer',
  }).click()
  const writer = teamStore.getByTestId('agent-listing-hero')
  await writer.getByRole('heading', { name: 'Release Notes Writer' }).waitFor()
  await writer.getByTestId('listing-trust-team').waitFor()
  await teamStore.getByTestId('listing-comes-instructions').click()
  await teamStore.getByTestId('listing-item-toggle').first().click()
  assert.match(await teamStore.getByTestId('listing-item-text').innerText(), /^# Release Notes Writer/)
  assert.deepEqual(await calls(teamStore), [])
  await teamStore.close()

  const page = await openAt(context, LISTING)
  const hero = page.getByTestId('agent-listing-hero')
  await hero.getByRole('heading', { name: 'Refund Desk' }).waitFor()
  await hero.getByTestId('listing-trust-reviewed').getByText('Public · Reviewed').waitFor()
  assert.equal(
    await hero.getByTestId('agent-listing-line').innerText(),
    'Published by Northwind · Version 3 · 4 Oct 2026',
  )
  assert.equal(await hero.getByTestId('agent-listing-add').innerText(), 'Add to my team')
  assert.equal(await hero.getByTestId('agent-listing-install-count').innerText(), 'Added by 37 teams')

  // About: what it comes with, from true counts; an app in each state; what needs granting; the model.
  const comes = page.getByTestId('listing-comes-with')
  await comes.getByTestId('listing-comes-instructions').getByText('how it works and how it talks', { exact: false }).waitFor()
  assert.match(await comes.getByTestId('listing-comes-procedures').innerText(), /Learned procedures · 3/)
  assert.match(await comes.getByTestId('listing-comes-lessons').innerText(), /Lessons from experience · 2/)
  assert.match(await comes.getByTestId('listing-comes-schedules').innerText(), /Schedules · 1 — Arrive switched off/)
  const asks = page.getByTestId('listing-asks-for')
  assert.equal(await asks.getByTestId('listing-app-stripe').getAttribute('data-app-state'), 'connected')
  await asks.getByTestId('listing-app-stripe').getByText('Connected in this team').waitFor()
  await asks.getByTestId('listing-app-zendesk').getByText('Not connected here', { exact: false }).waitFor()
  await asks.getByTestId('listing-app-northwind-erp').getByText('Not available on this Nessie').waitFor()
  await asks.getByTestId('listing-grant-mailbox').getByText('A mailbox of its own').waitFor()
  await page.getByTestId('listing-model').getByText('Published on GPT-5 mini (Medium).', { exact: false }).waitFor()
  await shoot(page, viewport, 'listing-about')

  // A "comes with" row is a door into What's inside, at its group.
  await comes.getByTestId('listing-comes-procedures').click()
  await page.getByTestId('listing-inside').waitFor()
  assert.match(await address(page), /tab=inside/)
  assert.match(await address(page), /group=learned/)
  const learned = page.getByTestId('listing-group-learned')
  await learned.getByText('Procedures (3)').waitFor()
  await learned.getByText('Examples and templates (1)').waitFor()
  await learned.getByText('Lessons from experience (2)').waitFor()

  // An item opens in place to its text, exactly as stored — markup is not rendered.
  const identity = page.getByTestId('listing-group-instructions').locator('li').first()
  await identity.getByTestId('listing-item-toggle').click()
  const text = identity.getByTestId('listing-item-text')
  await text.waitFor()
  assert.match(await text.innerText(), /^# Refund Desk/)
  assert.equal(await text.locator('h1').count(), 0)
  assert.equal(await identity.getByTestId('listing-item-toggle').getAttribute('aria-expanded'), 'true')
  await page.getByTestId('listing-group-documents').getByText('Procedure · Procedures').waitFor()
  await shoot(page, viewport, 'listing-inside')

  // Checks: dates and words, and always the last line.
  const tabs = page.getByRole('tablist', { name: 'Listing sections' })
  const openTab = async (name) => {
    if (await tabs.count()) await tabs.getByRole('tab', { name }).click()
    else {
      // Collapsed to a dropdown where the strip does not fit.
      await page.getByRole('button', { name: /About|What's inside|Checks|Versions|Manage/ }).first().click()
      await page.getByRole('listbox').getByRole('option', { name }).click()
    }
  }
  await openTab('Checks')
  const checks = page.getByTestId('listing-checks')
  assert.equal(await checks.getByTestId('listing-checked-on').innerText(), 'Checked automatically · 3 Oct 2026')
  assert.equal(await checks.getByTestId('listing-reviewed').innerText(), 'Read by Nessie staff · 4 Oct 2026')
  assert.equal(
    await checks.getByTestId('listing-not-guarantee').innerText(),
    'This is not a guarantee. Read its instructions before you add it.',
  )
  assert.equal(await checks.getByText(/safe/i).count(), 0)
  await shoot(page, viewport, 'listing-checks')
  await checks.getByTestId('listing-read-instructions').click()
  await page.getByTestId('listing-inside').waitFor()
  assert.match(await address(page), /group=instructions/)

  await openTab('Versions')
  const versions = page.getByTestId('listing-versions')
  await versions.getByTestId('listing-version-3').getByText('Listed').waitFor()
  await versions.getByTestId('listing-version-2').getByText('Replaced').waitFor()
  await versions.getByText('Learned how to handle late deliveries.').waitFor()
  // Somebody who does not manage it is not offered Manage.
  assert.equal(await page.getByRole('tab', { name: 'Manage' }).count(), 0)
  await page.close()

  // Already added here: named, linked, and a second copy is the secondary action.
  const installed = await openAt(context, LISTING, { viewer: 'installed' })
  await installed.getByTestId('agent-listing-installs').getByRole('link', { name: 'Refund Desk' }).waitFor()
  assert.equal(await installed.getByTestId('agent-listing-add').innerText(), 'Add another copy')
  await installed.close()

  // May not create an agent here: the control stays, disabled, with who can.
  const refused = await openAt(context, LISTING, { viewer: 'refused' })
  assert.equal(await refused.getByTestId('agent-listing-add').isDisabled(), true)
  await refused.getByTestId('agent-listing-refused').getByText('An owner or admin can.', { exact: false }).waitFor()
  await refused.close()

  // A team's own listing: nobody at Nessie read it, and what its publisher kept is said.
  const team = await openAt(context, `${LISTING}?tab=checks`, { listingAudience: 'team' })
  await team.getByTestId('agent-listing-hero').getByTestId('listing-trust-team').waitFor()
  assert.equal(
    await team.getByTestId('listing-reviewed').innerText(),
    'Nobody at Nessie has read this listing. It is shared inside your team.',
  )
  await team.getByTestId('listing-kept').getByText('The publisher kept 2 flagged passages.').waitFor()
  const kept = team.getByTestId('listing-kept')
  await kept.getByText('personality.md — Text that tells the agent to hide what it does.').waitFor()
  // To a reader the organisation is the publisher's, and the name that matched is never shown.
  await kept.getByText('Handle a refund — A name from the publisher\'s organisation.', { exact: true }).waitFor()
  assert.equal((await kept.innerText()).includes('“'), false)
  await shoot(team, viewport, 'listing-checks-team')
  // A kept finding leads to the item it is in, opened to its text.
  await kept.getByRole('button', { name: 'Handle a refund' }).click()
  const keptItem = team.getByTestId('listing-item-c0000000-0000-4000-8000-000000000003')
  await keptItem.getByTestId('listing-item-text').waitFor()
  assert.equal(await keptItem.getByTestId('listing-item-toggle').getAttribute('aria-expanded'), 'true')
  assert.match(await address(team), /tab=inside/)
  assert.match(await address(team), /item=c0000000-0000-4000-8000-000000000003/)
  await team.close()

  // Manage, listed: its state, the way to a new version, and withdrawing.
  const manage = await openAt(context, `${LISTING}?tab=manage`, { manage: 'listed' })
  const panel = manage.getByTestId('listing-manage')
  assert.equal(await panel.getByTestId('listing-manage-state').innerText(), 'Listed publicly.')
  assert.equal(
    await panel.getByTestId('listing-manage-publish').getAttribute('href'),
    '/admin/agents/d0000000-0000-4000-8000-000000000001/publish',
  )
  assert.equal(await panel.getByTestId('listing-manage-installs').innerText(), 'Added by 37 teams.')
  await shoot(manage, viewport, 'listing-manage')
  await panel.getByTestId('listing-manage-withdraw').click()
  const confirm = manage.getByRole('dialog')
  await confirm.getByText('Agents already added keep working.', { exact: false }).waitFor()
  await confirm.getByRole('button', { name: 'Withdraw from the store' }).click()
  await manage.getByTestId('listing-manage-state').getByText('Withdrawn.', { exact: false }).waitFor()
  assert.deepEqual((await calls(manage)).map((call) => `${call.method} ${call.path}`), [
    'POST /api/v1/agents/agent-store/listings/refund-desk/withdraw',
  ])
  await manage.close()

  // Manage, changes requested: the reviewer's words, and the draft to continue.
  const changes = await openAt(context, `${LISTING}?tab=manage`, { manage: 'changes' })
  await changes.getByTestId('listing-manage-decision').getByText('Remove the customer story from the working rules.').waitFor()
  assert.equal(await changes.getByTestId('listing-manage-open').innerText(), 'Changes were requested on version 4.')
  assert.equal(await changes.getByTestId('listing-manage-continue').innerText(), 'Continue draft')
  await changes.close()

  // Manage, source agent gone: no new version, and why.
  const gone = await openAt(context, `${LISTING}?tab=manage`, { manage: 'source-gone' })
  assert.equal(await gone.getByTestId('listing-manage-publish').isDisabled(), true)
  await gone.getByTestId('listing-manage-source-gone').waitFor()
  await gone.close()

  // A super-admin removes a public listing with a reason its publisher will read.
  const reviewer = await openAt(context, `${LISTING}?tab=manage`, { manage: 'reviewer' })
  await reviewer.getByTestId('listing-manage-remove').click()
  const form = reviewer.getByTestId('listing-remove-form')
  const submit = form.getByTestId('listing-remove-submit')
  const reasonField = form.getByRole('textbox')
  if (before) {
    assert.equal(await submit.isDisabled(), true)
  } else {
    assert.equal(await submit.isDisabled(), false)
    await submit.click()
    assert.equal(await reasonField.getAttribute('aria-invalid'), 'true')
    const errorId = await reasonField.getAttribute('aria-describedby')
    assert.ok(errorId)
    assert.equal(await form.locator(`#${errorId}`).getAttribute('role'), 'alert')
    assert.deepEqual(await calls(reviewer), [], 'a blank removal reason does not send a request')
  }
  await shoot(reviewer, viewport, `listing-remove-reason-error${before ? '-before' : '-after'}`)
  await reasonField.fill('It sends order details to a fixed address.')
  await submit.click()
  await form.waitFor({ state: 'detached' })
  assert.deepEqual(await calls(reviewer), [{
    body: { reason: 'It sends order details to a fixed address.' },
    method: 'POST',
    path: '/api/v1/agents/agent-store/listings/refund-desk/remove',
  }])
  await reviewer.close()

  // A listing that is not visible is a listing not found, in words.
  const missing = await openAt(context, '/admin/agent-store/not-here')
  await missing.getByTestId('agent-listing-missing')
    .getByText('This agent is not in the store, or is not shared with you.').waitFor()
  assert.equal(await missing.getByRole('button', { name: 'Retry' }).count(), 0)
  await missing.close()

  const interrupted = await openAt(context, LISTING, { failRead: 'listing' })
  await interrupted.getByRole('button', { name: 'Retry', exact: true }).click()
  await interrupted.getByTestId('agent-listing-add').waitFor()
  assert.deepEqual(await interrupted.evaluate(() => window.__agentStore.reads),
    { listing: 2, plan: 0, models: 0, tiers: 0 }, 'reading a listing does not prepare an install')
  await interrupted.close()

  // The hero's link out to an added agent leaves for that agent's page.
  const out = await openAt(context, LISTING, { viewer: 'installed' })
  await out.getByTestId('agent-listing-installs').getByRole('link', { name: 'Refund Desk' }).click()
  assert.equal(await leftTo(out), '/admin/agents/d0000000-0000-4000-8000-000000000099')
  await out.close()
}
