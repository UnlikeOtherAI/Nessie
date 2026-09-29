import assert from 'node:assert/strict'

import { openScenario, shoot, writes } from './helpers.mjs'

/**
 * Case 45: DeepCRM's `input_required` answers as approval cards in the
 * conversation — who may press each one in words, for an admin, the person
 * who asked, a member and someone not signed in with UnlikeOtherAI; the
 * confirmation variant; every decided line; a press sent with its note; and on
 * a phone the two buttons stacked full width.
 */

const card = (page, name) => page.locator(`[data-case="${name}"]`)
const approve = (page, name) => card(page, name).getByTestId('deep-crm-approval-approve')
const reject = (page, name) => card(page, name).getByTestId('deep-crm-approval-reject')

const standing = (page, name) => card(page, name).locator('[data-standing]').getAttribute('data-standing')

const openApprovals = async (browser, viewport, viewer) => {
  const opened = await openScenario(browser, viewport, `scenario=approvals&viewer=${viewer}`)
  await card(opened.page, 'declined').getByTestId('deep-crm-approval-resolved').waitFor()
  return opened
}

/** The pending card's buttons are disabled and say why, through `aria-describedby`. */
const assertBlocked = async (page, name, reason) => {
  assert.equal(await approve(page, name).isDisabled(), true, `${name}: Approve is disabled`)
  assert.equal(await reject(page, name).isDisabled(), true, `${name}: Reject is disabled`)
  const describedBy = await approve(page, name).getAttribute('aria-describedby')
  assert.equal(await page.locator(`[id="${describedBy}"]`).innerText(), reason, `${name}: the reason`)
}

const DECIDED = {
  approved: /^Approved by Jana · .+$/u,
  confirmed: /^Confirmed by Ondrej · .+$/u,
  declined: /^Declined by Ondrej · .+$/u,
  expired: /^Nobody decided within 23 hours$/u,
  rejected: /^Rejected by Jana · .+$/u,
  'team-off': /^DeepCRM was turned off for Sales before anyone decided$/u,
  'tool-changed': /^DeepCRM changed this tool before anyone decided$/u,
}

/** Stacked full width at 390, side by side at 1280. */
const assertButtonLayout = async (page, name, viewport) => {
  const [first, second] = await Promise.all([reject(page, name).boundingBox(), approve(page, name).boundingBox()])
  if (viewport.width === 390) {
    assert.equal(Math.round(first.x), Math.round(second.x), `${name}: stacked`)
    assert.ok(second.y > first.y, `${name}: Approve under Reject`)
    assert.ok(Math.abs(first.width - second.width) < 1 && first.width > 250, `${name}: full width`)
  } else {
    assert.equal(Math.round(first.y), Math.round(second.y), `${name}: side by side`)
    assert.ok(second.x > first.x, `${name}: Approve on the right`)
  }
}

export const approvalCards = async (browser, viewport) => {
  // A team admin: the merge is theirs to decide, the erase is an owner's, the confirmation Ondrej's.
  {
    const { close, page } = await openApprovals(browser, viewport, 'admin')
    const merge = card(page, 'merge-pending')
    assert.equal(await merge.getByRole('group').getAttribute('aria-labelledby') !== null, true)
    const text = await merge.innerText()
    for (const line of [
      'APPROVAL NEEDED · DEEPCRM',
      'Approve merging \'Anna Novak\' (B) into \'Anna Nováková\' (A)?',
      'Requires admin.',
      'Sales Assistant · asked by Ondrej · in DeepCRM for Sales',
      'A team admin or owner other than Ondrej approves this.',
    ]) assert.ok(text.toUpperCase().includes(line.toUpperCase()), `the merge card says "${line}"`)
    assert.match(text, /crm_merge_records\s+survivor_id: rec_8f2c, merged_ids: \[rec_1a7d\]/u)
    assert.equal(await standing(page, 'merge-pending'), 'may_press')
    await merge.getByLabel('Note (optional)').waitFor()
    await assertButtonLayout(page, 'merge-pending', viewport)
    assert.match(await card(page, 'erase-pending').innerText(), /Requires owner\./u)
    await assertBlocked(page, 'erase-pending', 'Only a team owner other than Ondrej approves this.')
    assert.match(await card(page, 'confirm-pending').innerText(), /CONFIRMATION NEEDED · DEEPCRM/iu)
    await assertBlocked(page, 'confirm-pending', 'Only Ondrej can confirm this.')
    for (const [name, line] of Object.entries(DECIDED)) {
      assert.match(await card(page, name).getByTestId('deep-crm-approval-resolved').innerText(), line, name)
    }
    await card(page, 'rejected').getByText('These are two different people — check the birth dates.').waitFor()
    await shoot(page, 'approval-card-admin', viewport)

    // The press is sent once, as the presser, with the note DeepCRM records beside it.
    await merge.getByLabel('Note (optional)').fill('Same person — checked the email.')
    await approve(page, 'merge-pending').click()
    await merge.getByTestId('deep-crm-approval-resolved').waitFor()
    assert.deepEqual((await writes(page)).at(-1), {
      body: { note: 'Same person — checked the email.', resolution: 'approved' },
      method: 'POST', path: '/api/approvals/72000000-0000-4000-8000-000000000001/resolve',
    })
    assert.match(await merge.getByTestId('deep-crm-approval-resolved').innerText(), /^Approved by Jana · /u)
    await merge.scrollIntoViewIfNeeded()
    await shoot(page, 'approval-card-approved', viewport, { fullPage: false })
    await close('approvals as admin')
  }
  // The person who asked: an approval is someone else's, a confirmation theirs alone.
  {
    const { close, page } = await openApprovals(browser, viewport, 'requester')
    await assertBlocked(page, 'merge-pending', 'You asked for this; someone else must approve it.')
    assert.equal(await standing(page, 'confirm-pending'), 'may_press')
    assert.deepEqual([await reject(page, 'confirm-pending').innerText(), await approve(page, 'confirm-pending')
      .innerText()], ['Don\'t', 'Confirm'])
    assert.equal(await card(page, 'confirm-pending').getByLabel('Note (optional)').count(), 0,
      'a confirmation carries no note')
    await assertButtonLayout(page, 'confirm-pending', viewport)
    await shoot(page, 'approval-card-requester', viewport)
    await approve(page, 'confirm-pending').click()
    await card(page, 'confirm-pending').getByTestId('deep-crm-approval-resolved').waitFor()
    assert.deepEqual((await writes(page)).at(-1).body, { resolution: 'approved' })
    assert.match(await card(page, 'confirm-pending').getByTestId('deep-crm-approval-resolved').innerText(),
      /^Confirmed by Ondrej · /u)
    await close('approvals as requester')
  }
  // A member, and an admin whose session carries no UnlikeOtherAI sign-in.
  for (const [viewer, reason] of [
    ['member', 'A team admin or owner other than Ondrej approves this.'],
    ['signed-out', 'Sign in with UnlikeOtherAI in Sales to answer this.'],
  ]) {
    const { close, page } = await openApprovals(browser, viewport, viewer)
    await assertBlocked(page, 'merge-pending', reason)
    await card(page, 'merge-pending').scrollIntoViewIfNeeded()
    await shoot(page, `approval-card-${viewer}`, viewport, { fullPage: false })
    assert.deepEqual(await writes(page), [], `${viewer}: nothing is sent`)
    await close(`approvals as ${viewer}`)
  }
}
