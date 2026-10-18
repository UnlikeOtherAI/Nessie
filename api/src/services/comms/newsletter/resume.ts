import { Prisma } from '@prisma/client'
import { prepareActorHumanAuthority, consumeActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { matchesActorAuthorityReference, type AuthorizedActionContext, type NewsletterResumeRequest,
  type NewsletterResumeProgress } from '@nessie/schemas'
import { createNewsletterSendAuthority, enqueueNewsletterSend, lockNewsletterCampaign, loadNewsletterCampaign,
  newsletterPendingSnapshot, normalizeNewsletterEmail, requireNewsletterSender, lockNewsletterSender,
  newsletterSenderBinding, NewsletterError,
  type NewsletterScope } from '@nessie/team-admin'
import { contactCrmProvider, contactViewer } from '../contacts/record-reader.js'
import type { ContactServiceDeps } from '../contacts/deps.js'

const conflict = () => new NewsletterError('NEWSLETTER_CONTENT_CONFLICT', 'The send changed. Review it and try again')
const expired = () => new NewsletterError('NEWSLETTER_AUDIENCE_NOT_READY',
  'The permission review expired. Confirm again to restart it', { resumeReviewExpired: true })
const unavailable = () => new NewsletterError('NEWSLETTER_AUDIENCE_NOT_READY',
  'The remaining recipients could not be confirmed. Review the audience before continuing')

/** Exact recipient-before-campaign order; no provider or identity HTTP occurs here. */
const lockRemaining = async <T>(contacts: ContactServiceDeps, scope: NewsletterScope, campaignId: string,
  use: (tx: Prisma.TransactionClient) => Promise<T>) => contacts.prisma.$transaction(async tx => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM newsletter_recipients
    WHERE campaign_id=${campaignId}::uuid AND state IN ('pending','sending') ORDER BY id FOR UPDATE`)
  await lockNewsletterCampaign(tx, scope, campaignId)
  return use(tx)
})

/** A large remaining audience is checked in bounded requests under the same original current person. */
export const resumeNewsletterCampaign = async (
  contacts: ContactServiceDeps, admission: HumanAuthorityAdmission, original: AuthorizedActionContext,
  originalScope: NewsletterScope, campaignId: string, input: NewsletterResumeRequest,
): Promise<NewsletterResumeProgress> => {
  const { prisma } = contacts
  if (original.actor.actorType !== 'user' || original.actor.actorId !== originalScope.userId
    || original.tenant.organizationId !== originalScope.organizationId
    || original.tenant.teamId !== originalScope.teamId) throw unavailable()
  const admitted = await prepareActorHumanAuthority(admission, original)
  if (admitted.decision.status !== 'allowed' || !admitted.actorContext) throw unavailable()
  const originalDecision = admitted.decision
  const actor = admitted.actorContext
  const scope = { ...originalScope, actorContext: actor }
  const campaign = await loadNewsletterCampaign(prisma, scope, campaignId)
  if (campaign.status !== 'sending' || campaign.currentSendAuthorityId !== input.expectedEpochId
    || campaign.contentRevision !== input.contentRevision
    || campaign.authorizationPause !== 'required' && campaign.currentSendAuthorityId !== null) throw conflict()
  const sender = await requireNewsletterSender(prisma, scope, campaign.senderConnectionId)
  if (sender.id !== input.senderConnectionId || sender.address !== input.senderAddress) throw conflict()
  const snapshot = await newsletterPendingSnapshot(prisma, campaignId)
  if (!snapshot.count) throw new NewsletterError('NEWSLETTER_NOBODY_TO_SEND_TO', 'Nobody is waiting for this email')
  if (await prisma.newsletterRecipient.count({ where: { campaignId, state: 'sending' } })) throw conflict()
  const authority = await prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
    organizationId: scope.organizationId, teamId: scope.teamId } } })
  if (!authority) throw unavailable()
  const review = input.reviewId ? await prisma.newsletterResumeReview.findUnique({ where: { id: input.reviewId },
    include: { epoch: true } }) : await lockRemaining(contacts, scope, campaignId, async tx => {
    const current = await loadNewsletterCampaign(tx, scope, campaignId)
    if (current.currentSendAuthorityId !== input.expectedEpochId || current.contentRevision !== input.contentRevision
      || current.status !== 'sending' || current.authorizationPause !== 'required'
        && current.currentSendAuthorityId !== null) throw conflict()
    const pending = await newsletterPendingSnapshot(tx, campaignId)
    if (pending.digest !== snapshot.digest) throw conflict()
    const epoch = await createNewsletterSendAuthority(tx, scope, { campaignId, actor,
      contentRevision: campaign.contentRevision, senderConnectionId: campaign.senderConnectionId,
      previousEpochId: input.expectedEpochId, kind: 'resume' })
    const created = await tx.newsletterResumeReview.create({ data: { epochId: epoch.id,
      expectedEpochId: input.expectedEpochId, admissionRecheckBy: originalDecision.recheckBy,
      crmAuthorityId: authority.id, crmAuthorityUpdatedAt: authority.updatedAt,
      pendingDigest: snapshot.digest, pendingCount: snapshot.count } })
    return { ...created, epoch }
  })
  if (!review || review.epoch.campaignId !== campaignId || review.epoch.userId !== scope.userId
    || review.expectedEpochId !== input.expectedEpochId || review.pendingDigest !== snapshot.digest
    || review.completedAt || review.epoch.contentRevision !== campaign.contentRevision
    || review.epoch.senderConnectionId !== campaign.senderConnectionId
    || !matchesActorAuthorityReference(review.epoch.actorContext, actor)) throw conflict()
  const deadline = review.admissionRecheckBy
  if (originalDecision.entitlements.kind === 'uoa' && !deadline || deadline && deadline.getTime() <= Date.now()) {
    throw expired()
  }
  if (review.epoch.senderBinding !== newsletterSenderBinding(sender)) throw conflict()
  if (review.crmAuthorityId !== authority.id
    || review.crmAuthorityUpdatedAt.getTime() !== authority.updatedAt.getTime()) throw conflict()
  const rows = await prisma.newsletterRecipient.findMany({ where: { campaignId, state: 'pending',
    ...(review.cursor ? { id: { gt: review.cursor } } : {}) }, orderBy: { id: 'asc' }, take: 16 })
  // A display cache is never an authorization input. Read each exact CRM reference as this person.
  const provider = await contactCrmProvider(contacts, authority, contactViewer(actor))
  for (let offset = 0; offset < rows.length; offset += 4) {
    if (deadline && deadline.getTime() <= Date.now()) throw expired()
    await Promise.all(rows.slice(offset, offset + 4).map(async row => {
      if (row.authorityId !== authority.id) throw unavailable()
      const record = await provider.get(row.providerRecordId)
      if (!record || !record.emails.some(email => normalizeNewsletterEmail(email) === row.email)) throw unavailable()
    }))
  }
  return lockRemaining(contacts, scope, campaignId, async tx => {
    const current = await loadNewsletterCampaign(tx, scope, campaignId)
    if (deadline && deadline.getTime() <= Date.now()) throw expired()
    const source = await tx.newsletterResumeReview.findUnique({ where: { id: review.id } })
    const pending = await newsletterPendingSnapshot(tx, campaignId)
    const crm = await tx.commsCrmAuthority.findFirst({ where: { id: authority.id,
      organizationId: scope.organizationId, teamId: scope.teamId }, select: { updatedAt: true } })
    const decision = await consumeActorHumanAuthority(tx, actor)
    if (decision.status !== 'allowed' || !crm || crm.updatedAt.getTime() !== authority.updatedAt.getTime()
      || !source || source.completedAt || source.cursor !== review.cursor
      || source.checkedCount !== review.checkedCount || pending.digest !== review.pendingDigest
      || current.status !== 'sending' || current.currentSendAuthorityId !== input.expectedEpochId
      || current.contentRevision !== input.contentRevision || current.senderConnectionId !== campaign.senderConnectionId
      || current.authorizationPause !== 'required' && current.currentSendAuthorityId !== null
      || await tx.newsletterRecipient.count({ where: { campaignId, state: 'sending' } })) {
      throw conflict()
    }
    const currentSender = await lockNewsletterSender(tx, scope, current.senderConnectionId)
    if (newsletterSenderBinding(currentSender) !== review.epoch.senderBinding
      || currentSender.address !== input.senderAddress) throw conflict()
    if (deadline && deadline.getTime() <= Date.now()) throw expired()
    if ((await consumeActorHumanAuthority(tx, actor)).status !== 'allowed') throw unavailable()
    const checked = review.checkedCount + rows.length
    const complete = checked === review.pendingCount
    await tx.newsletterResumeReview.update({ where: { id: review.id }, data: {
      cursor: rows.at(-1)?.id ?? review.cursor, checkedCount: checked,
      ...(complete ? { completedAt: new Date() } : {}) } })
    if (complete) {
      await tx.newsletterCampaign.update({ where: { id: campaignId }, data: {
        currentSendAuthorityId: review.epochId, authorizationPause: null, pausedUntil: null, pauseReason: null } })
      await enqueueNewsletterSend(tx, { campaignId, authorityEpochId: review.epochId })
    }
    return { reviewId: review.id, checked, total: review.pendingCount, complete }
  })
}
