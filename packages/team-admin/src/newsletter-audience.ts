import { Prisma, type PrismaClient } from '@prisma/client'
import { normalizeOutboundAddress } from '@nessie/agent-mail'
import {
  NewsletterSkippedSchema,
  emptyNewsletterSkipped,
  type NewsletterAudience,
  type NewsletterConsent,
  type NewsletterSkipped,
} from '@nessie/schemas'
import { z } from 'zod'

import {
  lockNewsletterCampaign,
  type NewsletterCampaignRow,
  type NewsletterDb,
} from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterScope } from './newsletter-errors.js'
import { newsletterSkippedEmails } from './newsletter-suppression.js'

/**
 * The database half of working out who a campaign goes to
 * (docs/standards/newsletter.md → "The people are the CRM's"). The people are
 * read from the CRM by the API, as the person sending; what is here is where
 * the reading has got to, the rows it makes, and the reasons somebody on the
 * list is not getting the email.
 *
 * It advances a step at a time, each in its own transaction with the campaign
 * held, so a request that is cut short loses nothing and two requests for one
 * campaign never count a person twice.
 */

const PositionSchema = z.object({
  /** The last row looked at in this phase; null before the first. */
  after: z.object({ addedAt: z.string().datetime().optional(), id: z.string().uuid() }).strict().nullable(),
  /** A resend's unopened recipients are copied first; then the list is read. */
  phase: z.enum(['unopened', 'members']),
}).strict()
export type NewsletterAudiencePosition = z.infer<typeof PositionSchema>

/** How the list stood when its reading began: enough to tell that somebody has joined or left since. */
const ListStampSchema = z.object({
  latestAt: z.string().datetime().nullable(),
  members: z.number().int().nonnegative(),
}).strict()
type ListStamp = z.infer<typeof ListStampSchema>

export const NewsletterAudienceProgressSchema = PositionSchema.extend({
  /** The CRM the list's members are read under; a member under another is nobody. */
  authorityId: z.string().uuid().nullable(),
  /** Who the people are read as: a send is admitted only on the audience its own sender read. */
  byUserId: z.string().uuid(),
  list: ListStampSchema,
  looked: z.number().int().nonnegative(),
  skipped: NewsletterSkippedSchema,
  total: z.number().int().nonnegative(),
}).strict()
export type NewsletterAudienceProgress = z.infer<typeof NewsletterAudienceProgressSchema>

export const newsletterAudienceProgress = (
  campaign: Pick<NewsletterCampaignRow, 'audienceProgress'>,
): NewsletterAudienceProgress | null => {
  const parsed = NewsletterAudienceProgressSchema.safeParse(campaign.audienceProgress)
  return parsed.success ? parsed.data : null
}

export const newsletterAudienceView = (campaign: NewsletterCampaignRow): NewsletterAudience => {
  const progress = newsletterAudienceProgress(campaign)
  return {
    looked: progress?.looked ?? 0,
    recipients: campaign.recipientCount,
    skipped: progress?.skipped ?? emptyNewsletterSkipped(),
    state: campaign.audienceState === 'ready' ? 'ready' : 'resolving',
    total: progress?.total ?? 0,
  }
}

/** The address a record is written to: its first that a mail server would take. */
export const newsletterRecordAddress = (emails: readonly string[]): string | null => {
  for (const email of emails) {
    const address = normalizeOutboundAddress(email)
    if (address) return address
  }
  return null
}

/** Forgets who the campaign was going to: the list changed, or the schedule was dropped. */
export const resetNewsletterAudience = async (tx: Prisma.TransactionClient, campaignId: string): Promise<void> => {
  await tx.newsletterRecipient.deleteMany({ where: { campaignId } })
  await tx.newsletterCampaign.update({
    where: { id: campaignId },
    data: { audienceProgress: Prisma.DbNull, audienceState: 'none', recipientCount: 0 },
  })
}

/** Delivered, never opened, still subscribed: the people *Resend › did not open* is for. */
export const newsletterUnopenedWhere = (campaignId: string): Prisma.NewsletterRecipientWhereInput => ({
  bounce: null,
  campaignId,
  firstOpenedAt: null,
  state: 'sent',
  unsubscribedAt: null,
})

type Source = { id: string; sentAt: Date | null }

/** Where a campaign's people come from: the whole list, or for a resend what the original missed. */
type Plan = { copies: boolean; reads: boolean; source: Source | null }

const audiencePlan = async (db: NewsletterDb, campaign: NewsletterCampaignRow): Promise<Plan> => {
  if (!campaign.resendNewPeople && !campaign.resendUnopened) return { copies: false, reads: true, source: null }
  const source = campaign.resendOfId
    ? await db.newsletterCampaign.findFirst({
        where: { id: campaign.resendOfId, organizationId: campaign.organizationId, teamId: campaign.teamId },
        select: { id: true, sentAt: true },
      })
    : null
  // A resend whose original is gone has nobody it missed; it never falls back to the whole list.
  return {
    copies: source !== null && campaign.resendUnopened,
    reads: source !== null && source.sentAt !== null && campaign.resendNewPeople,
    source,
  }
}

/**
 * The list's members a campaign reads: all of them, or for a resend the ones
 * who joined after the original went out and were not sent it. Only members
 * under the team's current CRM count (docs/standards/comms-contact-lists.md).
 */
const membersWhere = (listId: string, authorityId: string, source: Source | null): Prisma.Sql => {
  const joinedSince = source?.sentAt
    ? Prisma.sql`
      AND m.added_at > ${source.sentAt.toISOString()}::timestamp
      AND NOT EXISTS (
        SELECT 1 FROM newsletter_recipients r
         WHERE r.campaign_id = ${source.id}::uuid
           AND r.authority_id = m.authority_id
           AND r.provider_record_id = m.provider_record_id
      )`
    : Prisma.empty
  return Prisma.sql`m.list_id = ${listId}::uuid AND m.authority_id = ${authorityId}::uuid ${joinedSince}`
}

/** These members counted, with when the last of them joined. */
const stampMembers = async (
  db: NewsletterDb,
  listId: string,
  authorityId: string,
  source: Source | null,
): Promise<ListStamp> => {
  const rows = await db.$queryRaw<Array<{ latest: Date | null; members: bigint }>>(Prisma.sql`
    SELECT count(*) AS members, max(m.added_at) AS latest
      FROM comms_contact_list_members m
     WHERE ${membersWhere(listId, authorityId, source)}
  `)
  return { latestAt: rows[0]?.latest?.toISOString() ?? null, members: Number(rows[0]?.members ?? 0) }
}

/** The members a campaign reads, as they stand now; nobody when its plan reads no list. */
const stampOf = async (
  db: NewsletterDb,
  campaign: NewsletterCampaignRow,
  authorityId: string | null,
): Promise<ListStamp> => {
  const plan = await audiencePlan(db, campaign)
  return campaign.listId && authorityId && plan.reads
    ? stampMembers(db, campaign.listId, authorityId, plan.source)
    : { latestAt: null, members: 0 }
}

/**
 * Whether the list still stands as it did when this audience was read. Nobody
 * joins or leaves a list without moving its count or its newest member, so an
 * audience that was worked out before either is not the list any more, and is
 * neither sent on nor answered as ready.
 */
export const newsletterAudienceIsCurrent = async (
  db: NewsletterDb,
  campaign: NewsletterCampaignRow,
  progress: NewsletterAudienceProgress,
): Promise<boolean> => {
  const now = await stampOf(db, campaign, progress.authorityId)
  return now.members === progress.list.members && now.latestAt === progress.list.latestAt
}

/**
 * How many people each resend choice would reach, counted from the rows and
 * without the CRM. Somebody who has left or bounced since through another
 * campaign is still counted here; working out the resend's audience skips them.
 */
export const countNewsletterResendAudience = async (
  db: NewsletterDb,
  original: Pick<NewsletterCampaignRow, 'id' | 'listId' | 'sentAt'>,
  authorityId: string | null,
): Promise<{ newPeople: number; unopened: number }> => ({
  newPeople: original.listId && authorityId && original.sentAt
    ? (await stampMembers(db, original.listId, authorityId, original)).members
    : 0,
  unopened: await db.newsletterRecipient.count({ where: newsletterUnopenedWhere(original.id) }),
})

/**
 * Starts the audience over, as this person. Whatever was worked out before is
 * dropped: it was read as somebody else, or the list has moved since.
 */
export const beginNewsletterAudience = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  campaignId: string,
  authorityId: string | null,
): Promise<NewsletterCampaignRow> => prisma.$transaction(async (tx) => {
  const campaign = await lockNewsletterCampaign(tx, scope, campaignId)
  if (campaign.status !== 'draft') {
    throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft has an audience to work out')
  }
  if (!campaign.listId) {
    throw new NewsletterError('NEWSLETTER_NOT_READY', 'Choose who the campaign goes to', { missing: ['recipients'] })
  }
  await resetNewsletterAudience(tx, campaign.id)
  const plan = await audiencePlan(tx, campaign)
  const unopened = plan.source && plan.copies
    ? await tx.newsletterRecipient.count({ where: newsletterUnopenedWhere(plan.source.id) })
    : 0
  const list = await stampOf(tx, campaign, authorityId)
  const progress: NewsletterAudienceProgress = {
    after: null,
    authorityId,
    byUserId: scope.userId,
    list,
    looked: 0,
    phase: plan.copies ? 'unopened' : 'members',
    skipped: emptyNewsletterSkipped(),
    total: unopened + list.members,
  }
  await tx.newsletterCampaign.update({
    where: { id: campaign.id },
    data: { audienceProgress: progress, audienceState: 'resolving' },
  })
  return lockNewsletterCampaign(tx, scope, campaignId)
})

export type NewsletterAudienceCandidate = {
  authorityId: string
  email: string
  name: string
  providerRecordId: string
}

/**
 * What the next request reads: people already known, list members to read
 * from the CRM, or nothing. `consentRequired` says the list is one a contact
 * form fills, whose members are written to only once they confirmed marketing.
 */
export type NewsletterAudienceStep =
  | { kind: 'done' }
  | { candidates: NewsletterAudienceCandidate[]; kind: 'copy'; next: NewsletterAudiencePosition }
  | {
    consentRequired: boolean
    kind: 'read'
    members: Array<{ providerRecordId: string }>
    next: NewsletterAudiencePosition
  }

/**
 * Why a read member is not written to for their consent, or null when they
 * may be: whoever declined marketing never is, on any list; on a list that
 * requires consent nobody is until they confirmed it, and a record whose
 * consent the CRM could not say has not confirmed. Other lists send to
 * everyone else, as imported lists always have.
 */
export const newsletterConsentSkip = (
  consent: NewsletterConsent | null,
  consentRequired: boolean,
): 'declined' | 'notConfirmed' | null =>
  consent?.state === 'declined' ? 'declined'
    : consentRequired && consent?.state !== 'confirmed' ? 'notConfirmed'
      : null

export const nextNewsletterAudienceStep = async (
  db: NewsletterDb,
  campaign: NewsletterCampaignRow,
  progress: NewsletterAudienceProgress,
  take: { copy: number; read: number },
): Promise<NewsletterAudienceStep> => {
  const plan = await audiencePlan(db, campaign)
  let after = progress.after
  if (progress.phase === 'unopened') {
    const rows = plan.source && plan.copies
      ? await db.newsletterRecipient.findMany({
          where: { ...newsletterUnopenedWhere(plan.source.id), ...(after ? { id: { gt: after.id } } : {}) },
          orderBy: { id: 'asc' },
          take: take.copy,
          select: { authorityId: true, email: true, id: true, name: true, providerRecordId: true },
        })
      : []
    const last = rows.at(-1)
    if (last) {
      return {
        candidates: rows.map((row) => ({
          authorityId: row.authorityId, email: row.email, name: row.name, providerRecordId: row.providerRecordId,
        })),
        kind: 'copy',
        next: { after: { id: last.id }, phase: 'unopened' },
      }
    }
    after = null
  }
  if (!campaign.listId || !progress.authorityId || !plan.reads) return { kind: 'done' }
  const position = after?.addedAt
    ? Prisma.sql`AND (m.added_at, m.id) > (${after.addedAt}::timestamp, ${after.id}::uuid)`
    : Prisma.empty
  const members = await db.$queryRaw<Array<{ addedAt: Date; id: string; providerRecordId: string }>>(Prisma.sql`
    SELECT m.id, m.added_at AS "addedAt", m.provider_record_id AS "providerRecordId"
      FROM comms_contact_list_members m
     WHERE ${membersWhere(campaign.listId, progress.authorityId, plan.source)} ${position}
     ORDER BY m.added_at ASC, m.id ASC
     LIMIT ${take.read}
  `)
  const last = members.at(-1)
  if (!last) return { kind: 'done' }
  const list = await db.commsContactList.findUnique({
    where: { id: campaign.listId }, select: { consentRequired: true },
  })
  return {
    consentRequired: list?.consentRequired ?? false,
    kind: 'read',
    members: members.map((member) => ({ providerRecordId: member.providerRecordId })),
    next: { after: { addedAt: last.addedAt.toISOString(), id: last.id }, phase: 'members' },
  }
}

export type NewsletterAudienceOutcome = {
  candidates: NewsletterAudienceCandidate[]
  /** Read, and their record says they declined marketing: never a recipient. */
  declined: number
  /** List members or copied recipients looked at in this step. */
  looked: number
  /** Where the next step starts; null when there is nothing left to look at. */
  next: NewsletterAudiencePosition | null
  noEmail: number
  /** Read from a list that requires consent, and their marketing consent is not confirmed. */
  notConfirmed: number
  unreadable: number
}

const samePosition = (left: NewsletterAudiencePosition, right: NewsletterAudiencePosition): boolean =>
  left.phase === right.phase && left.after?.id === right.after?.id && left.after?.addedAt === right.after?.addedAt

const add = (skipped: NewsletterSkipped, more: NewsletterSkipped): NewsletterSkipped => ({
  bounced: skipped.bounced + more.bounced,
  declined: skipped.declined + more.declined,
  duplicate: skipped.duplicate + more.duplicate,
  noEmail: skipped.noEmail + more.noEmail,
  notConfirmed: skipped.notConfirmed + more.notConfirmed,
  unreadable: skipped.unreadable + more.unreadable,
  unsubscribed: skipped.unsubscribed + more.unsubscribed,
})

/**
 * Writes what one step found. `expected` is the place the step started from:
 * when the campaign is no longer there — another request got further, somebody
 * started over, it was sent — nothing is written and the campaign is answered
 * as it stands.
 */
export const commitNewsletterAudienceStep = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  campaignId: string,
  expected: NewsletterAudiencePosition,
  outcome: NewsletterAudienceOutcome,
): Promise<NewsletterCampaignRow> => prisma.$transaction(async (tx) => {
  const campaign = await lockNewsletterCampaign(tx, scope, campaignId)
  const progress = newsletterAudienceProgress(campaign)
  if (campaign.status !== 'draft' || campaign.audienceState !== 'resolving' || !progress
    || progress.byUserId !== scope.userId || !samePosition(progress, expected)) return campaign

  const people = new Map<string, NewsletterAudienceCandidate>()
  let unaddressed = 0
  let repeated = 0
  for (const candidate of outcome.candidates) {
    const email = normalizeOutboundAddress(candidate.email)
    if (!email) unaddressed += 1
    else if (people.has(email)) repeated += 1
    else people.set(email, { ...candidate, email })
  }
  const skips = await newsletterSkippedEmails(tx, {
    emails: [...people.keys()], listId: campaign.listId, teamId: campaign.teamId,
  })
  const admitted = [...people.values()].filter((person) => !skips.has(person.email))
  const inserted = admitted.length === 0 ? 0 : (await tx.newsletterRecipient.createMany({
    data: admitted.map((person) => ({
      authorityId: person.authorityId,
      campaignId: campaign.id,
      email: person.email,
      name: person.name,
      organizationId: campaign.organizationId,
      providerRecordId: person.providerRecordId,
      teamId: campaign.teamId,
    })),
    // A second record with an address already on this send: `@@unique([campaignId, email])`.
    skipDuplicates: true,
  })).count
  const kinds = [...skips.values()]
  const looked = progress.looked + outcome.looked
  const next: NewsletterAudienceProgress = {
    ...progress,
    ...(outcome.next ?? { after: progress.after, phase: progress.phase }),
    looked,
    skipped: add(progress.skipped, {
      bounced: kinds.filter((kind) => kind === 'bounced').length,
      declined: outcome.declined,
      duplicate: repeated + admitted.length - inserted,
      noEmail: outcome.noEmail + unaddressed,
      notConfirmed: outcome.notConfirmed,
      unreadable: outcome.unreadable,
      unsubscribed: kinds.filter((kind) => kind === 'unsubscribed').length,
    }),
    // The list can grow or shrink while it is read; the count ends where the reading did.
    total: outcome.next ? Math.max(progress.total, looked) : looked,
  }
  await tx.newsletterCampaign.update({
    where: { id: campaign.id },
    data: {
      audienceProgress: next,
      audienceState: outcome.next ? 'resolving' : 'ready',
      recipientCount: { increment: inserted },
    },
  })
  return lockNewsletterCampaign(tx, scope, campaignId)
})
