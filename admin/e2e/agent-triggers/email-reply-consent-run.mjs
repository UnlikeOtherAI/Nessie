import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { SHOTS, assertNoSidewaysScroll, openPage, settled } from './helpers.mjs'

const TERMS = 'Personal Assistant will reply to hello@deepwater.test from business@example.test, '
  + 'in the same email thread. It never copies anyone in or starts new emails.'
const ASKED = 'Personal Assistant asked to reply automatically to hello@deepwater.test.'
const repliesSection = (page) => page.locator('section', {
  has: page.getByRole('heading', { name: 'Automatic replies', exact: true }),
})
const writes = (page) => page.evaluate(() => window.__emailReplyConsentWrites)
const reads = (page) => page.evaluate(() => window.__emailReplyConsentReads)
const retryRead = (page) => repliesSection(page).getByRole('button', { name: 'Retry', exact: true })
const shoot = (page, name, width) => page.screenshot({ path: resolve(SHOTS, `${name}-${width}.png`) })

/**
 * The owner allows automatic replies with one press on the mounted real
 * TriggerDetail; an agent's request is answered with Allow or Decline. A
 * request never activates anything by itself.
 */
export const emailReplyConsentFlow = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { page, context, errors } = await openPage(browser, options, 'email-consent')
  try {
    const section = repliesSection(page)
    await section.getByText('Automatic replies are off.', { exact: true }).waitFor()
    await section.getByText(TERMS, { exact: true }).waitFor()
    assert.equal(await section.getByRole('button', { name: 'Allow', exact: true }).count(), 0,
      'no agent asked, so there is nothing to answer')
    for (const removed of ['Review reply permission', 'Only reply to', 'Awaiting your review']) {
      assert.equal(await section.getByText(removed, { exact: true }).count(), 0, `${removed} is gone`)
    }
    await section.getByRole('combobox', { name: 'Project information' }).selectOption(
      '60000000-0000-4000-8000-000000000011')
    await section.getByRole('combobox', { name: 'Allow for' }).selectOption('10m')
    await settled(page)
    await assertNoSidewaysScroll(page, `${name} owner allow`)
    await shoot(page, 'email-reply-review', width)
    assert.deepEqual(await writes(page), [], 'reading and choosing grant nothing')
    await section.getByRole('button', { name: 'Allow automatic replies', exact: true }).click()
    await section.getByText('Allowed', { exact: true }).waitFor()
    await section.getByText('Ends', { exact: true }).waitFor()
    await section.getByText('Project decisions', { exact: true }).waitFor()
    assert.equal(await section.locator('dd').getByText('Until I stop it', { exact: true }).count(), 0,
      'the selected ten-minute permission has an actual expiry')
    await section.getByText('Saved instructions', { exact: true }).click()
    await settled(page)
    await shoot(page, 'email-reply-allowed', width)
    await section.getByRole('button', { name: 'Stop automatic replies', exact: true }).click()
    await section.getByText('Stopped', { exact: true }).waitFor()
    await shoot(page, 'email-reply-stopped', width)
    const sent = await writes(page)
    assert.deepEqual(sent.map(write => write.path.split('/').at(-1)), ['request', 'approve', 'revoke'])
    assert.deepEqual(sent[0].body, { projectId: '60000000-0000-4000-8000-000000000011',
      senderAccount: { kind: 'mailbox', id: '60000000-0000-4000-8000-000000000712' } })
    assert.deepEqual(sent[1].body, { duration: '10m' })
    assert.deepEqual(sent[2].body, {})
    assert.deepEqual(errors, [])
  } finally { await context.close() }

  const asked = await openPage(browser, options, 'email-consent&permission=pending')
  try {
    const section = repliesSection(asked.page)
    await section.getByText(ASKED, { exact: true }).waitFor()
    await section.getByText(TERMS, { exact: true }).waitFor()
    assert.equal(await section.getByText('Ends', { exact: true }).count(), 0, 'a request is never presented as allowed')
    assert.equal(await section.getByRole('combobox', { name: 'Allow for' }).inputValue(), '30d')
    await settled(asked.page)
    await assertNoSidewaysScroll(asked.page, `${name} agent request`)
    await shoot(asked.page, 'email-reply-agent-request', width)
    assert.deepEqual(await writes(asked.page), [])
    await section.getByRole('button', { name: 'Allow', exact: true }).click()
    await section.getByText('Allowed', { exact: true }).waitFor()
    const sent = await writes(asked.page)
    assert.equal(sent.length, 1, 'answering the request approves exactly it; no second request')
    assert.match(sent[0].path, /\/60000000-0000-4000-8000-000000000713\/approve$/)
    assert.deepEqual(sent[0].body, { duration: '30d' })
    assert.deepEqual(asked.errors, [])
  } finally { await asked.context.close() }

  const declined = await openPage(browser, options, 'email-consent&permission=pending&refuse=refresh')
  try {
    const section = repliesSection(declined.page)
    await section.getByRole('button', { name: 'Decline', exact: true }).click()
    // A failed refresh must not let the old pending request be approved or declined again.
    await retryRead(declined.page).waitFor()
    assert.equal(await section.getByText(ASKED, { exact: true }).count(), 0)
    assert.equal(await section.getByRole('button', { name: /^(Allow|Decline)$/ }).count(), 0)
    await retryRead(declined.page).click()
    await section.getByText('Stopped', { exact: true }).waitFor()
    const sent = await writes(declined.page)
    assert.deepEqual(sent.map(write => write.path.split('/').at(-1)), ['revoke'])
    await shoot(declined.page, 'email-reply-declined', width)
    assert.deepEqual(declined.errors, [])
  } finally { await declined.context.close() }

  const invalidated = await openPage(browser, options, 'email-consent&permission=unavailable')
  try {
    const section = repliesSection(invalidated.page)
    await section.getByText('Needs a new review', { exact: true }).waitFor()
    assert.equal(await section.getByText('Ends', { exact: true }).count(), 0,
      'an invalidated unapproved request has no grant duration')
    assert.equal(await section.locator('dd').getByText('Until I stop it', { exact: true }).count(), 0,
      'the duration is only offered, never shown as granted')
    assert.equal(await section.getByRole('button', { name: 'Allow', exact: true }).count(), 0)
    await section.getByRole('button', { name: 'Allow automatic replies', exact: true }).waitFor()
    assert.deepEqual(await writes(invalidated.page), [])
    await shoot(invalidated.page, 'email-reply-needs-review', width)
    assert.deepEqual(invalidated.errors, [])
  } finally { await invalidated.context.close() }

  const denied = await openPage(browser, options, 'email-consent&refuse=1')
  try {
    await denied.page.getByRole('alert').filter({ hasText: 'Permission could not be checked' }).waitFor()
    await retryRead(denied.page).click()
    await denied.page.waitForFunction(() => window.__emailReplyConsentReads === 2)
    await retryRead(denied.page).waitFor()
    assert.equal(await denied.page.getByRole('button', { name: 'Allow automatic replies', exact: true }).count(), 0)
    assert.deepEqual(await writes(denied.page), [])
    await shoot(denied.page, 'email-reply-denied', width)
    assert.deepEqual(denied.errors, [])
  } finally { await denied.context.close() }

  const interrupted = await openPage(browser, options, 'email-consent&permission=pending&refuse=once&owner=0')
  try {
    const section = repliesSection(interrupted.page)
    await retryRead(interrupted.page).click()
    await section.getByText(ASKED, { exact: true }).waitFor()
    await section.getByRole('button', { name: 'Decline', exact: true }).waitFor()
    assert.equal(await section.getByRole('button', { name: 'Allow', exact: true }).count(), 0)
    assert.equal(await section.getByRole('combobox', { name: 'Allow for' }).count(), 0)
    assert.equal(await reads(interrupted.page), 2)
    assert.deepEqual(await writes(interrupted.page), [])
    assert.deepEqual(interrupted.errors, [])
  } finally { await interrupted.context.close() }

  const refusedWrite = await openPage(browser, options, 'email-consent&permission=pending&refuseWrite=1')
  try {
    const section = repliesSection(refusedWrite.page)
    await section.getByRole('button', { name: 'Allow', exact: true }).click()
    await section.getByRole('alert').waitFor()
    await section.getByText(ASKED, { exact: true }).waitFor()
    assert.equal(await section.getByText('Allowed', { exact: true }).count(), 0)
    assert.equal((await writes(refusedWrite.page)).length, 1)
    await shoot(refusedWrite.page, 'email-reply-activation-refused', width)
    assert.deepEqual(refusedWrite.errors, [])
  } finally { await refusedWrite.context.close() }
}
