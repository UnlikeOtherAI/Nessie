import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { SHOTS, assertNoSidewaysScroll, openPage, settled } from './helpers.mjs'

/** Owner review uses the mounted real TriggerDetail; the agent's request never activates a permission. */
export const emailReplyConsentFlow = async (browser, { name, options }) => {
  const { page, context, errors } = await openPage(browser, options, 'email-consent')
  try {
    const section = page.locator('section', { has: page.getByRole('heading', { name: 'Automatic replies', exact: true }) })
    await section.getByText('Automatic replies are off.', { exact: true }).waitFor()
    assert.equal(await section.getByRole('button', { name: 'Allow automatic replies', exact: true }).count(), 0)
    await section.getByRole('combobox', { name: 'Project information' }).selectOption(
      '60000000-0000-4000-8000-000000000011')
    await section.getByRole('button', { name: 'Review reply permission', exact: true }).click()
    await section.getByText('Awaiting your review', { exact: true }).waitFor()
    assert.equal(await section.getByText('Ends', { exact: true }).count(), 0, 'pending is never presented as indefinite')
    await section.getByText('business@example.test', { exact: true }).waitFor()
    await section.getByText('hello@deepwater.test', { exact: true }).waitFor()
    await section.getByText('Saved instructions', { exact: true }).click()
    await settled(page)
    await assertNoSidewaysScroll(page, `${name} exact reply review`)
    await page.screenshot({ path: resolve(SHOTS, `email-reply-review-${options.viewport.width}.png`) })
    assert.equal((await page.evaluate(() => window.__emailReplyConsentWrites)).length, 1)
    await section.getByRole('combobox', { name: 'Allow for' }).selectOption('10m')
    await section.getByRole('button', { name: 'Allow automatic replies', exact: true }).click()
    await section.getByText('Allowed', { exact: true }).waitFor()
    await section.getByText('Ends', { exact: true }).waitFor()
    assert.equal(await section.getByText('Until I stop it', { exact: true }).count(), 0,
      'the selected ten-minute permission has an actual expiry')
    await page.screenshot({ path: resolve(SHOTS, `email-reply-allowed-${options.viewport.width}.png`) })
    await section.getByRole('button', { name: 'Stop automatic replies', exact: true }).click()
    await section.getByText('Stopped', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(SHOTS, `email-reply-stopped-${options.viewport.width}.png`) })
    const writes = await page.evaluate(() => window.__emailReplyConsentWrites)
    assert.equal(writes.length, 3)
    assert.deepEqual(writes[0].body, { projectId: '60000000-0000-4000-8000-000000000011',
      senderAccount: { kind: 'mailbox', id: '60000000-0000-4000-8000-000000000712' } })
    assert.deepEqual(writes[1].body, { duration: '10m' })
    assert.deepEqual(writes[2].body, {})
    assert.deepEqual(errors, [])
  } finally { await context.close() }
  const invalidated = await openPage(browser, options, 'email-consent&permission=unavailable')
  try {
    const section = invalidated.page.locator('section', {
      has: invalidated.page.getByRole('heading', { name: 'Automatic replies', exact: true }),
    })
    await section.getByText('Needs a new review', { exact: true }).waitFor()
    assert.equal(await section.getByText('Ends', { exact: true }).count(), 0,
      'an invalidated unapproved request has no grant duration')
    assert.equal(await section.getByText('Until I stop it', { exact: true }).count(), 0)
    assert.equal(await section.getByRole('button', { name: 'Allow automatic replies', exact: true }).count(), 0)
    await section.getByRole('button', { name: 'Review reply permission', exact: true }).waitFor()
    assert.deepEqual(await invalidated.page.evaluate(() => window.__emailReplyConsentWrites), [])
    await invalidated.page.screenshot({ path: resolve(SHOTS, `email-reply-needs-review-${options.viewport.width}.png`) })
    assert.deepEqual(invalidated.errors, [])
  } finally { await invalidated.context.close() }
  const denied = await openPage(browser, options, 'email-consent&refuse=1')
  try {
    await denied.page.getByRole('alert').filter({ hasText: 'Permission could not be checked' }).waitFor()
    assert.equal(await denied.page.getByRole('button', { name: 'Allow automatic replies', exact: true }).count(), 0)
    await denied.page.screenshot({ path: resolve(SHOTS, `email-reply-denied-${options.viewport.width}.png`) })
    assert.deepEqual(denied.errors, [])
  } finally { await denied.context.close() }
  const refusedWrite = await openPage(browser, options, 'email-consent&permission=pending&refuseWrite=1')
  try {
    const section = refusedWrite.page.locator('section', {
      has: refusedWrite.page.getByRole('heading', { name: 'Automatic replies', exact: true }),
    })
    await section.getByRole('button', { name: 'Allow automatic replies', exact: true }).click()
    await section.getByRole('alert').waitFor()
    await section.getByText('Awaiting your review', { exact: true }).waitFor()
    assert.equal(await section.getByText('Allowed', { exact: true }).count(), 0)
    assert.equal((await refusedWrite.page.evaluate(() => window.__emailReplyConsentWrites)).length, 1)
    await refusedWrite.page.screenshot({
      path: resolve(SHOTS, `email-reply-activation-refused-${options.viewport.width}.png`),
    })
    assert.deepEqual(refusedWrite.errors, [])
  } finally { await refusedWrite.context.close() }
}
