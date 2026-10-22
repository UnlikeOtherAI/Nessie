import assert from 'node:assert/strict'
import { AuthorizedActionContextSchema, NEWSLETTER_SEND_FAILURES } from '@nessie/schemas'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { createNewsletterSendAuthority, newsletterMessageId } from '@nessie/team-admin'
import { claimRecipients, settleRecipient, settleStaleClaims } from '../../src/control/newsletter/recipients.js'
import { loadNewsletterCampaignSource, pauseNewsletterAuthorization, stampAuthorizedNewsletterRecipient }
  from '../../src/control/newsletter/campaign-authority.js'
import { reviveStalledNewsletterCampaigns } from '../../src/control/newsletter/sweep.js'
import { sendNewsletterBatch } from '../../src/control/newsletter/send-batch.js'
import { ageClaims, campaignOf, fakeMailbox, people, withNewsletter, type NewsletterFixture } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

const successor = async (f: NewsletterFixture, campaignId: string) => {
  const campaign = await campaignOf(f, campaignId)
  const scope = { organizationId: f.organizationId, teamId: f.teamId, userId: f.memberId }
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: f.memberId },
    tenant: { organizationId: f.organizationId, teamId: f.teamId }, actionContext: { requestId: 'explicit-resume-test' } })
  const admission = createUoaHumanAdmission(f.prisma)
  const current = await prepareActorHumanAuthority(admission, actor)
  assert.ok(current.actorContext)
  return f.prisma.$transaction(async tx => {
    const epoch = await createNewsletterSendAuthority(tx, scope, { campaignId, actor: current.actorContext!,
      contentRevision: campaign.contentRevision, senderConnectionId: f.mailboxId,
      previousEpochId: campaign.currentSendAuthorityId, kind: 'resume' })
    await tx.newsletterCampaign.update({ where: { id: campaignId }, data: { currentSendAuthorityId: epoch.id,
      authorizationPause: 'required', pausedUntil: new Date(Date.now() + 60_000), pauseReason: 'providerLimit' } })
    return epoch
  })
}

runDatabaseTest('a late original SMTP result settles only its own attempt and never resumes a successor', async () => {
  await withNewsletter(async f => {
    const emails = people(4)
    const id = await f.campaign(emails)
    const old = await campaignOf(f, id)
    assert.ok(old.currentSendAuthorityId)
    const source = await loadNewsletterCampaignSource(f.prisma, id, old.currentSendAuthorityId)
    assert.ok(source)
    const claimed = await claimRecipients(f.prisma, id, 3, old.currentSendAuthorityId)
    assert.equal(claimed.length, 3)
    for (const row of claimed.slice(0, 2)) assert.equal(await stampAuthorizedNewsletterRecipient(f.prisma, source,
      undefined, row, newsletterMessageId(row.attemptId, f.address)), 'allowed')
    await ageClaims(f, id)
    assert.deepEqual(await settleStaleClaims(f.prisma, id, NEWSLETTER_SEND_FAILURES.outcomeUnknown),
      { failed: 2, released: 1 })
    const epoch = await successor(f, id)
    const accepted = claimed[0]!
    const messageId = newsletterMessageId(accepted.attemptId, f.address)
    assert.equal(await settleRecipient(f.prisma, accepted, messageId, { to: 'sent' }), true)
    const after = await campaignOf(f, id)
    assert.equal(after.currentSendAuthorityId, epoch.id)
    assert.equal(after.authorizationPause, 'required')
    assert.equal(after.pauseReason, 'providerLimit')
    assert.ok(after.pausedUntil)
    assert.equal(await settleRecipient(f.prisma, accepted, messageId,
      { to: 'failed', failure: NEWSLETTER_SEND_FAILURES.connectionLost }), false)
    assert.equal((await f.prisma.newsletterSendAttempt.findUniqueOrThrow({
      where: { id: accepted.attemptId } })).outcome,
      'sent', 'a later failure cannot rewrite the accepted result')
    await pauseNewsletterAuthorization(f.prisma, source, 'unavailable')
    assert.equal((await campaignOf(f, id)).authorizationPause, 'required')
    const mailbox = fakeMailbox()
    await sendNewsletterBatch(f.deps(mailbox), { campaignId: id, authorityEpochId: old.currentSendAuthorityId },
      { signal: new AbortController().signal })
    assert.equal(mailbox.handedOver.length, 0, 'an old queued job cannot adopt the new source')
    await f.prisma.newsletterCampaign.update({ where: { id }, data: {
      authorizationPause: null, pausedUntil: null, pauseReason: null } })
    await sendNewsletterBatch(f.deps(mailbox), { campaignId: id, authorityEpochId: epoch.id },
      { signal: new AbortController().signal })
    assert.deepEqual(mailbox.handedOverTo().sort(), emails.slice(2).sort())
    assert.equal((await f.recipients(id)).get(emails[1]!)?.failure, NEWSLETTER_SEND_FAILURES.outcomeUnknown,
      'the other unknown SMTP outcome is never retried')
    await assert.rejects(f.prisma.newsletterSendAttempt.update({ where: { id: accepted.attemptId },
      data: { authorityEpochId: epoch.id } }), 'an attempt keeps its original source')
  })
})

runDatabaseTest('changed mailbox configuration cannot be adopted by a saved newsletter source', async () => {
  await withNewsletter(async f => {
    const id = await f.campaign(people(1))
    const epoch = await successor(f, id)
    await f.prisma.newsletterCampaign.update({ where: { id }, data: {
      authorizationPause: null, pausedUntil: null, pauseReason: null } })
    await f.prisma.mailboxConnection.update({ where: { id: f.mailboxId },
      data: { ownershipRevision: { increment: 1 } } })
    const mailbox = fakeMailbox()
    await sendNewsletterBatch(f.deps(mailbox), { campaignId: id, authorityEpochId: epoch.id },
      { signal: new AbortController().signal })
    assert.equal(mailbox.state.sessions, 0, 'a changed source is refused before SMTP authentication')
    assert.equal(mailbox.handedOver.length, 0)
    assert.equal((await campaignOf(f, id)).authorizationPause, 'required')
    const source = await loadNewsletterCampaignSource(f.prisma, id, epoch.id)
    assert.ok(source)
    await pauseNewsletterAuthorization(f.prisma, source, 'unavailable')
    assert.equal((await campaignOf(f, id)).authorizationPause, 'required',
      'a lagging outage result cannot turn required confirmation into an automatic retry')
  })
})


runDatabaseTest('permission-held sends recover abandoned claims without adopting a newer source', async () => {
  await withNewsletter(async f => {
    const id = await f.campaign(people(2))
    const original = await campaignOf(f, id)
    assert.ok(original.currentSendAuthorityId)
    const source = await loadNewsletterCampaignSource(f.prisma, id, original.currentSendAuthorityId)
    assert.ok(source)
    const claimed = await claimRecipients(f.prisma, id, 2, original.currentSendAuthorityId)
    const first = claimed[0]!
    assert.equal(await stampAuthorizedNewsletterRecipient(f.prisma, source, undefined, first,
      newsletterMessageId(first.attemptId, f.address)), 'allowed')
    await ageClaims(f, id)
    await f.prisma.newsletterCampaign.update({ where: { id }, data: { authorizationPause: 'required' } })
    await reviveStalledNewsletterCampaigns(f.prisma)
    const states = [...(await f.recipients(id)).values()].map(row => row.state).sort()
    assert.deepEqual(states, ['failed', 'pending'])
    assert.equal((await campaignOf(f, id)).authorizationPause, 'required')
    assert.equal((await f.queued(id)).length, 0, 'recovery does not queue a replacement authorization')
  })
})
