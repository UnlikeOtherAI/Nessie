import { Prisma, type PrismaClient } from '@prisma/client'
import { captureSavedActorAuthority } from '@nessie/runtime'
import { enqueueQueueJob } from '@nessie/db'
import {
  NEWSLETTER_SEND_TOPIC,
  newsletterMissingSteps,
  type NewsletterCampaign,
  type NewsletterSendContext,
  type NewsletterSendJob,
  type NewsletterSetupStep,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import {
  newsletterAudienceIsCurrent,
  newsletterAudienceProgress,
  resetNewsletterAudience,
} from './newsletter-audience.js'
import {
  lockNewsletterCampaign,
  newsletterCampaignContent,
  newsletterCampaignInclude,
  newsletterCampaignSummary,
  newsletterCampaignView,
  type NewsletterCampaignRow,
  type NewsletterDb,
} from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterScope } from './newsletter-errors.js'
import type { MailboxConnectionRow } from './mailbox-connection-endpoints.js'
import { createNewsletterSendAuthority } from './newsletter-send-authority.js'
import { requireNewsletterSender } from './newsletter-senders.js'

/**
 * Admission: the one step that turns a draft into a campaign that is going
 * out (docs/standards/newsletter.md → "Sending"). Send and Schedule both come
 * through it, in one transaction with the campaign held, so a draft is
 * admitted once and with the email, audience and sender it was checked with.
 */

/** The draft with nothing missing among these steps, or the refusal that names what is. */
const requireSteps = (campaign: NewsletterCampaignRow, steps: readonly NewsletterSetupStep[]): void => {
  if (campaign.status !== 'draft') {
    throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'This campaign has already been sent or scheduled')
  }
  const hasContent = newsletterCampaignContent(campaign).content.length > 0
  const missing = newsletterMissingSteps(newsletterCampaignSummary(campaign, hasContent))
    .filter((step) => steps.includes(step))
  if (missing.length > 0) {
    throw new NewsletterError('NEWSLETTER_NOT_READY', 'The campaign is not ready to send', { missing })
  }
}

/**
 * What a test needs: an email, a subject and a mailbox this person may send
 * through. Nobody is on the other end of it, so the list is not asked for.
 */
export const requireNewsletterTestable = async (
  db: NewsletterDb,
  scope: NewsletterScope,
  campaign: NewsletterCampaignRow,
): Promise<MailboxConnectionRow> => {
  requireSteps(campaign, ['sender', 'subject', 'content'])
  return requireNewsletterSender(db, scope, campaign.senderConnectionId)
}

/**
 * Everything a send requires of a draft, and of the time it is to go at. The
 * audience must be the one this person read, of the list as it stands: the
 * people are the CRM's answer to whoever asked, a send is that person's, and
 * somebody taken off the list since must not get it
 * (docs/standards/newsletter.md → "The people are the CRM's"). Asked before
 * the pictures are copied to public addresses, and again with the campaign
 * held.
 */
export const requireNewsletterAdmissible = async (
  db: NewsletterDb,
  scope: NewsletterScope,
  campaign: NewsletterCampaignRow,
  when: { now: Date; scheduleAt: Date | null },
): Promise<MailboxConnectionRow> => {
  requireSteps(campaign, ['recipients', 'sender', 'subject', 'content'])
  if (when.scheduleAt && when.scheduleAt <= when.now) {
    throw new NewsletterError('NEWSLETTER_SCHEDULE_IN_PAST', 'Choose a time that has not passed')
  }
  const sender = await requireNewsletterSender(db, scope, campaign.senderConnectionId)
  const audience = newsletterAudienceProgress(campaign)
  if (campaign.audienceState !== 'ready' || audience?.byUserId !== scope.userId
    || !await newsletterAudienceIsCurrent(db, campaign, audience)) {
    throw new NewsletterError('NEWSLETTER_AUDIENCE_NOT_READY', 'Work out who the campaign goes to first')
  }
  const waiting = await db.newsletterRecipient.count({ where: { campaignId: campaign.id, state: 'pending' } })
  if (waiting === 0) throw new NewsletterError('NEWSLETTER_NOBODY_TO_SEND_TO', 'Nobody on the list can be sent this')
  return sender
}

export type NewsletterAdmission = {
  actorContext?: AuthorizedActionContext
  campaignId: string
  /** The revision `sendContext` was built from: its link table is that email's. */
  contentRevision: number
  /** When it goes out; null sends it now. */
  scheduleAt: Date | null
  sendContext: NewsletterSendContext
}

export const admitNewsletterCampaign = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  input: NewsletterAdmission,
  now: Date = new Date(),
): Promise<NewsletterCampaign> => prisma.$transaction(async (tx) => {
  const campaign = await lockNewsletterCampaign(tx, scope, input.campaignId)
  await requireNewsletterAdmissible(tx, scope, campaign, { now, scheduleAt: input.scheduleAt })
  if (campaign.contentRevision !== input.contentRevision) {
    throw new NewsletterError('NEWSLETTER_CONTENT_CONFLICT', 'The email changed while it was being sent; try again', {
      contentRevision: campaign.contentRevision,
    })
  }
  if (!input.actorContext) throw new NewsletterError('NEWSLETTER_NOT_READY', 'A person must authorize this send')
  const authorization = input.actorContext
    ? await captureSavedActorAuthority(tx, scope, input.actorContext) : null
  const organization = await tx.organization.findUnique({ where: { id: scope.organizationId },
    select: { externalOrgId: true } })
  if (authorization && authorization.decision.status !== 'allowed'
    || organization?.externalOrgId && !authorization?.origin) {
    throw new NewsletterError('NEWSLETTER_NOT_READY', 'The campaign is not ready to send')
  }
  const epoch = input.actorContext ? await createNewsletterSendAuthority(tx, scope, { campaignId: campaign.id,
    actor: input.actorContext, contentRevision: campaign.contentRevision,
    senderConnectionId: campaign.senderConnectionId,
    previousEpochId: campaign.currentSendAuthorityId, kind: 'initial' }) : null
  const admitted = await tx.newsletterCampaign.update({
    where: { id: campaign.id },
    data: {
      currentSendAuthorityId: epoch?.id ?? null, authorizationPause: null,
      sendContext: input.sendContext as unknown as Prisma.InputJsonValue,
      sendActorContext: authorization?.origin ?? Prisma.DbNull,
      sentByUserId: scope.userId,
      ...(input.scheduleAt
        ? { scheduledFor: input.scheduleAt, status: 'scheduled' }
        : { sentAt: now, status: 'sending' }),
    },
    include: newsletterCampaignInclude,
  })
  // A scheduled campaign is started by the worker's sweep; one sent now is started here, once.
  if (!input.scheduleAt) {
    const job: NewsletterSendJob = { campaignId: campaign.id, ...(epoch ? { authorityEpochId: epoch.id } : {}) }
    await enqueueQueueJob(tx, {
      idempotencyKey: `newsletter-send:${campaign.id}`, payload: job, topic: NEWSLETTER_SEND_TOPIC,
    })
  }
  return newsletterCampaignView(admitted, now)
})

/**
 * Back to a draft. The audience goes with the schedule: it was the list as it
 * stood, read by the person who scheduled it, and whoever sends it next reads
 * it again.
 */
export const unscheduleNewsletterCampaign = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
): Promise<NewsletterCampaign> => prisma.$transaction(async (tx) => {
  const campaign = await lockNewsletterCampaign(tx, scope, id)
  if (campaign.status !== 'scheduled') {
    throw new NewsletterError('NEWSLETTER_NOT_SCHEDULED', 'This campaign is not waiting to be sent')
  }
  await resetNewsletterAudience(tx, campaign.id)
  return newsletterCampaignView(await tx.newsletterCampaign.update({
    where: { id: campaign.id },
    data: { scheduledFor: null, sendContext: Prisma.DbNull, sendActorContext: Prisma.DbNull,
      sentByUserId: null, authorizationPause: null, status: 'draft' },
    include: newsletterCampaignInclude,
  }))
})

export * from './newsletter-send-authority.js'
