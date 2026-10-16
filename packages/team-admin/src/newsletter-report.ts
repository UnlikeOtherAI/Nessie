import { Prisma, type NewsletterRecipient as RecipientRow, type PrismaClient } from '@prisma/client'
import {
  NEWSLETTER_ACTIVITY_EVENT,
  NEWSLETTER_UNSUBSCRIBE_REASONS,
  NewsletterUnsubscribeReasonSchema,
  emptyNewsletterSkipped,
  type NewsletterCampaignReport,
  type NewsletterConsent,
  type NewsletterRecipient,
  type NewsletterRecipientFilter,
  type NewsletterRecipientOutcome,
  type NewsletterRecipientPage,
  type NewsletterRecordStanding,
} from '@nessie/schemas'

import { buildAccessibleChannelWhere } from './agent-record.js'
import { countNewsletterResendAudience, newsletterAudienceProgress } from './newsletter-audience.js'
import {
  loadNewsletterCampaign,
  newsletterCampaignSendContext,
  type NewsletterDb,
} from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterScope, type NewsletterTeamScope } from './newsletter-errors.js'

/**
 * What a team reads back about a campaign (docs/standards/newsletter.md →
 * "Public addresses"): its totals, its first day, its links and why people
 * left, from the events; and the people it went to, from their delivery rows.
 * Nothing here reads the CRM: a row carries the address and name the email
 * went to, and the record's address for whoever wants the person.
 */

const HOUR_MS = 3_600_000

/** What became of a recipient, the worst news first; a click implies the email was opened. */
export const newsletterRecipientOutcome = (
  row: Pick<RecipientRow, 'clickCount' | 'firstOpenedAt' | 'state' | 'unsubscribedAt'>,
): NewsletterRecipientOutcome => {
  if (row.state === 'bounced') return 'bounced'
  if (row.state === 'failed') return 'failed'
  if (row.state !== 'sent') return 'waiting'
  if (row.unsubscribedAt) return 'unsubscribed'
  if (row.clickCount > 0) return 'clicked'
  return row.firstOpenedAt ? 'opened' : 'unopened'
}

/**
 * Where the campaign's follow-up agent was last woken about it: the thread its
 * latest `newsletter.activity` delivery ran in, while the reader may open
 * that conversation — the team's follow-up room, under the one gate every
 * thread read takes (`buildAccessibleChannelWhere`). A read with no person
 * behind it — an agent's follow-up wake — has nobody to open it for.
 */
const readFollowUpConversation = async (
  db: NewsletterDb,
  scope: NewsletterReportScope,
  campaignId: string,
): Promise<NewsletterCampaignReport['followUpConversation']> => {
  if (!scope.userId) return null
  const deliveries = await db.agentTriggerDelivery.findMany({
    where: {
      subjectKey: campaignId,
      trigger: {
        eventName: NEWSLETTER_ACTIVITY_EVENT, agent: { organizationId: scope.organizationId, teamId: scope.teamId },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 10,
    select: { payload: true },
  })
  // A wake the limit refused has no thread; the latest one that ran is the conversation.
  const threadId = deliveries
    .map((row) => (row.payload as { threadId?: unknown } | null)?.threadId)
    .find((value): value is string => typeof value === 'string')
  if (!threadId) return null
  const thread = await db.thread.findFirst({
    where: {
      id: threadId,
      channel: buildAccessibleChannelWhere({ ...scope, includeAllOrgChannels: false, userId: scope.userId }),
    },
    select: { channelId: true, id: true },
  })
  return thread ? { channelId: thread.channelId, threadId: thread.id } : null
}

/** The team, and the person reading when there is one: only they can be pointed at a conversation. */
export type NewsletterReportScope = NewsletterTeamScope & { userId?: string | null }

export const readNewsletterReport = async (
  db: NewsletterDb,
  scope: NewsletterReportScope,
  campaignId: string,
  /** The CRM the team's lists are read under now, for counting who joined since. */
  authorityId: string | null,
): Promise<NewsletterCampaignReport> => {
  const campaign = await loadNewsletterCampaign(db, scope, campaignId)
  const [totals, hours, clicks, reasons, resendAudience, followUpConversation] = await Promise.all([
    db.newsletterEvent.groupBy({ by: ['kind'], where: { campaignId: campaign.id }, _count: { _all: true } }),
    campaign.sentAt ? db.$queryRaw<Array<{ count: bigint; hour: number; kind: string }>>(Prisma.sql`
      SELECT kind, floor(extract(epoch FROM occurred_at - ${campaign.sentAt.toISOString()}::timestamp) / 3600)::int AS hour,
             count(*) AS count
        FROM newsletter_events
       WHERE campaign_id = ${campaign.id}::uuid
         AND occurred_at >= ${campaign.sentAt.toISOString()}::timestamp
         AND occurred_at < ${new Date(campaign.sentAt.getTime() + 24 * HOUR_MS).toISOString()}::timestamp
       GROUP BY kind, hour
    `) : [],
    db.$queryRaw<Array<{ link: number; total: bigint; unique: bigint }>>(Prisma.sql`
      SELECT link_index AS link, count(*) AS total, count(DISTINCT recipient_id) AS "unique"
        FROM newsletter_events
       WHERE campaign_id = ${campaign.id}::uuid AND kind = 'click' AND link_index IS NOT NULL
       GROUP BY link_index
    `),
    db.newsletterRecipient.groupBy({
      by: ['unsubscribeReason'],
      where: { campaignId: campaign.id, unsubscribedAt: { not: null } },
      _count: { _all: true },
    }),
    campaign.status === 'sent'
      ? countNewsletterResendAudience(db, campaign, authorityId)
      : { newPeople: 0, unopened: 0 },
    readFollowUpConversation(db, scope, campaign.id),
  ])
  const total = (kind: string) => totals.find((row) => row.kind === kind)?._count._all ?? 0
  const inHour = (kind: string, hour: number) =>
    Number(hours.find((row) => row.kind === kind && row.hour === hour)?.count ?? 0)
  const clicked = new Map(clicks.map((row) => [row.link, row]))
  const unsubscribeReasons: NewsletterCampaignReport['unsubscribeReasons'] = Object.fromEntries(
    [...NEWSLETTER_UNSUBSCRIBE_REASONS, 'unspecified' as const].map((reason) => [reason, 0]),
  )
  for (const row of reasons) {
    const reason = NewsletterUnsubscribeReasonSchema.safeParse(row.unsubscribeReason)
    const key = reason.success ? reason.data : 'unspecified'
    unsubscribeReasons[key] = (unsubscribeReasons[key] ?? 0) + row._count._all
  }
  return {
    clicksTotal: total('click'),
    firstDay: Array.from({ length: 24 }, (_, hour) => ({
      clicks: inHour('click', hour), hour, opens: inHour('open', hour),
    })),
    followUpConversation,
    links: (newsletterCampaignSendContext(campaign)?.links ?? []).map((link, index) => ({
      clickedUnique: Number(clicked.get(index)?.unique ?? 0),
      clicksTotal: Number(clicked.get(index)?.total ?? 0),
      label: link.label,
      url: link.url,
    })),
    opensTotal: total('open'),
    resendAudience,
    skipped: newsletterAudienceProgress(campaign)?.skipped ?? emptyNewsletterSkipped(),
    unsubscribeReasons,
  }
}

/** The strip's filters are facts, so each one's rows add up to the campaign's own count of it. */
const FILTERS: Record<NewsletterRecipientFilter, Prisma.NewsletterRecipientWhereInput> = {
  all: {},
  bounced: { state: 'bounced' },
  clicked: { clickCount: { gt: 0 } },
  opened: { firstOpenedAt: { not: null } },
  unopened: { firstOpenedAt: null, state: 'sent' },
  unsubscribed: { unsubscribedAt: { not: null } },
}

const encodeCursor = (email: string): string => Buffer.from(JSON.stringify({ e: email }), 'utf8').toString('base64url')

const decodeCursor = (cursor: string): string => {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (typeof value === 'object' && value !== null && typeof (value as { e?: unknown }).e === 'string') {
      return (value as { e: string }).e
    }
  } catch { /* answered below */ }
  throw new NewsletterError('VALIDATION_ERROR', 'The page cursor is not one this list gave out')
}

const latest = (...times: Array<Date | null>): string | null => {
  const last = Math.max(...times.map((time) => time?.getTime() ?? 0))
  return last > 0 ? new Date(last).toISOString() : null
}

/**
 * A page of a campaign's recipients by address, which is unique on a send and
 * never changes, so a page boundary stays where it was while people open and
 * click.
 */
export const listNewsletterRecipients = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  campaignId: string,
  query: { cursor?: string | undefined; filter: NewsletterRecipientFilter; limit: number; q?: string | undefined },
): Promise<NewsletterRecipientPage> => {
  const campaign = await loadNewsletterCampaign(db, scope, campaignId)
  // What a person typed is text. Prisma hands `contains` to LIKE as written, where `%` and `_`
  // are wildcards: unescaped, a search for "100%" finds everybody.
  const search = query.q?.trim().replace(/[\\%_]/g, '\\$&')
  const where: Prisma.NewsletterRecipientWhereInput = {
    AND: [
      { campaignId: campaign.id },
      FILTERS[query.filter],
      ...(search ? [{ OR: [
        { email: { contains: search, mode: 'insensitive' as const } },
        { name: { contains: search, mode: 'insensitive' as const } },
      ] }] : []),
    ],
  }
  const [rows, total] = await Promise.all([
    db.newsletterRecipient.findMany({
      where: { AND: [where, ...(query.cursor ? [{ email: { gt: decodeCursor(query.cursor) } }] : [])] },
      orderBy: { email: 'asc' },
      take: query.limit + 1,
    }),
    db.newsletterRecipient.count({ where }),
  ])
  const page = rows.slice(0, query.limit)
  const authorities = new Map((await db.commsCrmAuthority.findMany({
    where: { id: { in: [...new Set(page.map((row) => row.authorityId))] }, organizationId: scope.organizationId },
    select: { externalTeamId: true, id: true, provider: true, teamId: true },
  })).map((row) => [row.id, row]))
  const hasMore = rows.length > query.limit
  return {
    meta: { hasMore, nextCursor: hasMore ? encodeCursor(page.at(-1)?.email ?? '') : null, prevCursor: null, total },
    rows: page.map((row): NewsletterRecipient => {
      const authority = authorities.get(row.authorityId)
      // A team's CRM authority is one row for its life, so a recipient always has the one it was read under.
      if (!authority) throw new Error(`Newsletter recipient ${row.id} names a CRM authority that does not exist`)
      const reason = NewsletterUnsubscribeReasonSchema.safeParse(row.unsubscribeReason)
      return {
        bounce: row.bounce === 'hard' || row.bounce === 'soft' ? row.bounce : null,
        clicks: row.clickCount,
        email: row.email,
        failure: row.failure,
        id: row.id,
        lastActivityAt: latest(row.lastOpenedAt, row.lastClickedAt, row.unsubscribedAt),
        name: row.name,
        opens: row.openCount,
        outcome: newsletterRecipientOutcome(row),
        // The address the Contacts pages use for a record (`contactRecordKey`).
        record: {
          provider: authority.provider,
          recordId: row.providerRecordId,
          teamKey: authority.externalTeamId ?? authority.teamId,
        },
        unsubscribe: row.unsubscribedAt && (row.unsubscribeScope === 'list' || row.unsubscribeScope === 'all')
          ? { reason: reason.success ? reason.data : null, scope: row.unsubscribeScope }
          : null,
      }
    }),
  }
}

const RECENT_CAMPAIGNS = 10

/**
 * What the newsletters know about one CRM record, for its page: whether they
 * skip an address of the person's and why, and the last campaigns they were
 * sent. The record is one of the team's current CRM, which a team has exactly
 * one of, so its id is all the page needs to name; a team with no CRM has
 * nobody to stand anywhere. The skip list is by address, so it is read for
 * the addresses the sends themselves used for the record as well as for the
 * rows that name it.
 */
export const readNewsletterRecordStanding = async (
  db: NewsletterDb,
  scope: NewsletterScope,
  recordId: string,
  /** The person's marketing consent as the CRM answered the reader; null when it could not say. */
  consent: NewsletterConsent | null,
): Promise<NewsletterRecordStanding> => {
  const authority = await db.commsCrmAuthority.findFirst({
    where: { organizationId: scope.organizationId, teamId: scope.teamId },
    select: { id: true },
  })
  if (!authority) return { consent: null, recent: [], skipped: [] }
  const mine = { authorityId: authority.id, providerRecordId: recordId, teamId: scope.teamId }
  const sent = await db.newsletterRecipient.findMany({
    where: { ...mine, campaign: { status: { in: ['sending', 'sent'] } } },
    orderBy: [{ campaign: { sentAt: 'desc' } }, { id: 'desc' }],
    take: RECENT_CAMPAIGNS,
    include: { campaign: { select: { id: true, name: true, sentAt: true } } },
  })
  const emails = (await db.newsletterRecipient.findMany({ where: mine, distinct: ['email'], select: { email: true } }))
    .map((row) => row.email)
  const skipped = await db.newsletterSuppression.findMany({
    where: { teamId: scope.teamId, OR: [{ authorityId: authority.id, providerRecordId: recordId },
      ...(emails.length > 0 ? [{ email: { in: emails } }] : [])] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { list: { select: { id: true, name: true } } },
  })
  return {
    consent,
    recent: sent.map((row) => ({
      campaignId: row.campaign.id,
      name: row.campaign.name,
      outcome: newsletterRecipientOutcome(row),
      sentAt: row.campaign.sentAt?.toISOString() ?? null,
    })),
    skipped: skipped.map((row) => {
      const reason = NewsletterUnsubscribeReasonSchema.safeParse(row.reason)
      return {
        at: row.createdAt.toISOString(),
        email: row.email,
        id: row.id,
        kind: row.kind === 'bounced' ? 'bounced' as const : 'unsubscribed' as const,
        list: row.list,
        reason: row.kind === 'unsubscribed' && reason.success ? reason.data : null,
      }
    }),
  }
}

/** Lets newsletters reach an address again: one row of the team's skip list goes. */
export const removeNewsletterSuppression = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
): Promise<void> => {
  const removed = await prisma.newsletterSuppression.deleteMany({
    where: { id, organizationId: scope.organizationId, teamId: scope.teamId },
  })
  if (removed.count === 0) throw new NewsletterError('NOT_FOUND', 'This address is not on the skip list')
}
