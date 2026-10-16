import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  NEWSLETTER_FOLLOW_UP_TOPIC,
  newsletterEffectiveAgent,
  type NewsletterFollowUpJob,
  type NewsletterPublicUnsubscribe,
  type NewsletterUnsubscribeReason,
  type NewsletterUnsubscribeScope,
} from '@nessie/schemas'

import { newsletterCampaignSendContext, type NewsletterDb } from './newsletter-campaign-view.js'
import { enqueueNewsletterConsentWrite } from './newsletter-consent.js'
import { readNewsletterFollowUp } from './newsletter-settings.js'
import { NEWSLETTER_ALL_LISTS, addNewsletterSuppression } from './newsletter-suppression.js'

/**
 * What comes back from a sent email (docs/standards/newsletter.md → "Public
 * addresses", "Leaving, and coming back"): an open, a click, somebody leaving
 * and somebody coming back. Each is one transaction that writes the fact
 * where it is read — the event, the recipient's own counters, and the
 * campaign's unique counts, which move only the first time a person does a
 * thing.
 *
 * A caller names a recipient by an id it took from a verified token; nothing
 * here is reached with a session, and nothing here says more than the email's
 * own holder already knows.
 *
 * Rows are taken in one order, the recipient's and then its campaign's.
 * Anything else that writes both in one transaction — the sender settling a
 * delivery — takes them in that order too, so the two never wait on each
 * other.
 */

/** Opens come in bursts from a mail app and its proxies; a second one this soon is the same look. */
const SAME_OPEN_MS = 60_000

/** How long activity gathers before the follow-up agent is told, and the width of one telling. */
export const NEWSLETTER_FOLLOW_UP_DELAY_MS = 10 * 60_000

const campaignFacts = {
  agentId: true, id: true, listId: true, organizationId: true, sendContext: true, teamId: true,
} satisfies Prisma.NewsletterCampaignSelect

const holdRecipient = async (tx: Prisma.TransactionClient, recipientId: string) => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM newsletter_recipients WHERE id = ${recipientId}::uuid FOR UPDATE`)
  return tx.newsletterRecipient.findUnique({
    where: { id: recipientId },
    include: { campaign: { select: campaignFacts } },
  })
}

type Held = NonNullable<Awaited<ReturnType<typeof holdRecipient>>>

/** A copy that reached a mail server, or is on its way to one: the only kind anybody can open. */
const wasSent = (recipient: Held): boolean => recipient.state === 'sent' || recipient.state === 'sending'

/**
 * Tells the campaign's follow-up agent, later and once: every open, click and
 * unsubscribe inside one window shares a job, so a burst of opens is one
 * telling and not a thousand.
 */
const queueFollowUp = async (tx: Prisma.TransactionClient, campaign: Held['campaign'], now: Date): Promise<void> => {
  const follows = campaign.agentId !== null
    || newsletterEffectiveAgent(campaign, await readNewsletterFollowUp(tx, campaign, campaign.listId)) !== null
  if (!follows) return
  const job: NewsletterFollowUpJob = { campaignId: campaign.id }
  await enqueueQueueJob(tx, {
    delayMs: NEWSLETTER_FOLLOW_UP_DELAY_MS,
    idempotencyKey: `newsletter-follow-up:${campaign.id}:${Math.floor(now.getTime() / NEWSLETTER_FOLLOW_UP_DELAY_MS)}`,
    payload: job,
    topic: NEWSLETTER_FOLLOW_UP_TOPIC,
  })
}

/**
 * Counts an open. `missing` when no such recipient exists; otherwise the pixel
 * is served whether or not this load was counted, so a mail app learns nothing
 * from asking twice.
 */
export const recordNewsletterOpen = async (
  prisma: PrismaClient,
  recipientId: string,
  now: Date = new Date(),
): Promise<'counted' | 'missing' | 'uncounted'> => prisma.$transaction(async (tx) => {
  const recipient = await holdRecipient(tx, recipientId)
  if (!recipient) return 'missing'
  const again = recipient.lastOpenedAt !== null && now.getTime() - recipient.lastOpenedAt.getTime() < SAME_OPEN_MS
  if (!wasSent(recipient) || again) return 'uncounted'
  await tx.newsletterRecipient.update({
    where: { id: recipient.id },
    data: { firstOpenedAt: recipient.firstOpenedAt ?? now, lastOpenedAt: now, openCount: { increment: 1 } },
  })
  await tx.newsletterEvent.create({
    data: { campaignId: recipient.campaignId, kind: 'open', occurredAt: now, recipientId: recipient.id },
  })
  if (!recipient.firstOpenedAt) {
    await tx.newsletterCampaign.update({ where: { id: recipient.campaignId }, data: { openedCount: { increment: 1 } } })
  }
  await queueFollowUp(tx, recipient.campaign, now)
  return 'counted'
})

/** Where a place in the campaign's link table leads: a web address the email itself carried, or nothing. */
const linkAt = (recipient: Held, linkIndex: number): string | null => {
  const url = newsletterCampaignSendContext(recipient.campaign)?.links[linkIndex]?.url
  return url && /^https?:\/\//i.test(url) ? url : null
}

/** Where a counted link leads, for a request that only asks (a HEAD) and so counts nothing. */
export const readNewsletterLink = async (
  db: NewsletterDb,
  recipientId: string,
  linkIndex: number,
): Promise<string | null> => {
  const recipient = await db.newsletterRecipient.findUnique({
    where: { id: recipientId },
    include: { campaign: { select: campaignFacts } },
  })
  return recipient ? linkAt(recipient, linkIndex) : null
}

/**
 * Counts a click and answers where it leads: that place in the campaign's
 * link table and nowhere else, or nothing for a place the table does not
 * have. Somebody who clicks has the email open, so a first click is also the
 * first open of a reader whose mail app shows no pictures.
 */
export const recordNewsletterClick = async (
  prisma: PrismaClient,
  recipientId: string,
  linkIndex: number,
  now: Date = new Date(),
): Promise<string | null> => prisma.$transaction(async (tx) => {
  const recipient = await holdRecipient(tx, recipientId)
  const url = recipient ? linkAt(recipient, linkIndex) : null
  if (!recipient || !url) return null
  if (!wasSent(recipient)) return url
  await tx.newsletterRecipient.update({
    where: { id: recipient.id },
    // `lastOpenedAt` stays the pixel's own: set here, it would make the picture the reader's mail
    // app loads a moment after their click look like a second load of the same look, and drop it.
    data: {
      clickCount: { increment: 1 },
      firstClickedAt: recipient.firstClickedAt ?? now,
      firstOpenedAt: recipient.firstOpenedAt ?? now,
      lastClickedAt: now,
    },
  })
  await tx.newsletterEvent.create({
    data: { campaignId: recipient.campaignId, kind: 'click', linkIndex, occurredAt: now, recipientId: recipient.id },
  })
  const first = {
    ...(recipient.firstClickedAt ? {} : { clickedCount: { increment: 1 } }),
    ...(recipient.firstOpenedAt ? {} : { openedCount: { increment: 1 } }),
  }
  if (Object.keys(first).length > 0) {
    await tx.newsletterCampaign.update({ where: { id: recipient.campaignId }, data: first })
  }
  await queueFollowUp(tx, recipient.campaign, now)
  return url
})

/** How far the stop goes for this address now: the skip list's answer, not the campaign's memory of it. */
const standing = async (db: NewsletterDb, recipient: Held): Promise<NewsletterUnsubscribeScope | null> => {
  const rows = await db.newsletterSuppression.findMany({
    where: {
      email: recipient.email,
      kind: 'unsubscribed',
      scopeKey: { in: [NEWSLETTER_ALL_LISTS, ...(recipient.campaign.listId ? [recipient.campaign.listId] : [])] },
      teamId: recipient.teamId,
    },
    select: { scopeKey: true },
  })
  if (rows.some((row) => row.scopeKey === NEWSLETTER_ALL_LISTS)) return 'all'
  return rows.length > 0 ? 'list' : null
}

const publicView = async (db: NewsletterDb, recipient: Held): Promise<NewsletterPublicUnsubscribe> => {
  const said = newsletterCampaignSendContext(recipient.campaign)?.teamName
  const team = said ? null : await db.team.findUnique({ where: { id: recipient.teamId }, select: { name: true } })
  return { email: recipient.email, scope: await standing(db, recipient), teamName: said ?? team?.name ?? '' }
}

/** What the unsubscribe page shows for a recipient, or nothing when the recipient is gone. */
export const readNewsletterUnsubscribe = async (
  prisma: PrismaClient,
  recipientId: string,
): Promise<NewsletterPublicUnsubscribe | null> => {
  const recipient = await prisma.newsletterRecipient.findUnique({
    where: { id: recipientId },
    include: { campaign: { select: campaignFacts } },
  })
  return recipient ? publicView(prisma, recipient) : null
}

/**
 * Takes the address off the list, or off every list of the team, in the
 * request that asks. A person counts once however often they ask: a second
 * request changes nothing but a reason given late, and widening from the list
 * to everything moves them from one count to the other.
 */
export const unsubscribeNewsletterRecipient = async (
  prisma: PrismaClient,
  input: { reason: NewsletterUnsubscribeReason | null; recipientId: string; scope: NewsletterUnsubscribeScope },
  now: Date = new Date(),
): Promise<NewsletterPublicUnsubscribe | null> => prisma.$transaction(async (tx) => {
  const recipient = await holdRecipient(tx, input.recipientId)
  if (!recipient) return null
  const { campaign } = recipient
  // With its list gone there is no "this list" left to leave; the person still asked for the mail to stop.
  const scope: NewsletterUnsubscribeScope = campaign.listId ? input.scope : 'all'
  await addNewsletterSuppression(tx, {
    authorityId: recipient.authorityId,
    campaignId: campaign.id,
    email: recipient.email,
    kind: 'unsubscribed',
    listId: scope === 'list' ? campaign.listId : null,
    organizationId: campaign.organizationId,
    providerRecordId: recipient.providerRecordId,
    reason: input.reason,
    teamId: campaign.teamId,
  })
  const before = recipient.unsubscribeScope
  const widened = before === 'list' && scope === 'all'
  await tx.newsletterRecipient.update({
    where: { id: recipient.id },
    data: {
      unsubscribeReason: input.reason ?? recipient.unsubscribeReason,
      unsubscribeScope: before === 'all' ? 'all' : scope,
      unsubscribedAt: recipient.unsubscribedAt ?? now,
    },
  })
  if (!before || widened) {
    await tx.newsletterCampaign.update({
      where: { id: campaign.id },
      data: scope === 'all'
        ? { unsubscribedAllCount: { increment: 1 }, ...(widened ? { unsubscribedListCount: { decrement: 1 } } : {}) }
        : { unsubscribedListCount: { increment: 1 } },
    })
  }
  if (!before) await queueFollowUp(tx, campaign, now)
  // Leaving every newsletter is the person declining marketing, which the CRM holds for every product.
  if (scope === 'all') {
    await enqueueNewsletterConsentWrite(tx, {
      at: now.toISOString(), email: recipient.email, source: 'unsubscribe', state: 'declined', teamId: campaign.teamId,
    })
  }
  return publicView(tx, recipient)
})

/**
 * The person's own undo: newsletters reach the address again, for this list
 * and for the team as a whole, and the campaign no longer counts them as
 * lost. A stop they asked for on another list is theirs to keep, and a bounce
 * was never theirs to lift.
 */
export const resubscribeNewsletterRecipient = async (
  prisma: PrismaClient,
  recipientId: string,
  now: Date = new Date(),
): Promise<NewsletterPublicUnsubscribe | null> => prisma.$transaction(async (tx) => {
  const recipient = await holdRecipient(tx, recipientId)
  if (!recipient) return null
  const { campaign } = recipient
  await tx.newsletterSuppression.deleteMany({
    where: {
      email: recipient.email,
      kind: 'unsubscribed',
      scopeKey: { in: [NEWSLETTER_ALL_LISTS, ...(campaign.listId ? [campaign.listId] : [])] },
      teamId: recipient.teamId,
    },
  })
  if (recipient.unsubscribeScope) {
    await tx.newsletterRecipient.update({
      where: { id: recipient.id },
      data: { unsubscribeReason: null, unsubscribeScope: null, unsubscribedAt: null },
    })
    await tx.newsletterCampaign.update({
      where: { id: campaign.id },
      data: recipient.unsubscribeScope === 'all'
        ? { unsubscribedAllCount: { decrement: 1 } }
        : { unsubscribedListCount: { decrement: 1 } },
    })
  }
  // Their own *Subscribe again* is consent given again, in the CRM as here.
  await enqueueNewsletterConsentWrite(tx, {
    at: now.toISOString(), email: recipient.email, source: 'resubscribe', state: 'confirmed', teamId: recipient.teamId,
  })
  return publicView(tx, recipient)
})
