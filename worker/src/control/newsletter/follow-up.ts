import { Prisma, type PrismaClient } from '@prisma/client'
import {
  INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON,
  NEWSLETTER_ACTIVITY_BOUNDS,
  NEWSLETTER_ACTIVITY_EVENT,
  NEWSLETTER_FOLLOW_UP_TOPIC,
  NewsletterSendContextSchema,
  NewsletterUnsubscribeReasonSchema,
  NewsletterUnsubscribeScopeSchema,
  newsletterEffectiveAgent,
  type NewsletterActivityPerson,
  type NewsletterFollowUpJob,
} from '@nessie/schemas'

import { enqueueQueueJob } from '../../queue.js'
import { fireInternalEvent, type InternalEventFireOutcome } from '../internal-event-fire.js'
import {
  buildNewsletterActivityPayload,
  newsletterActivitySummary,
  type NewsletterActivityRead,
} from './follow-up-payload.js'

/**
 * The `newsletter.follow-up` job (docs/standards/newsletter.md → "Follow-up"):
 * a campaign's follow-up agent is told what recipients did since it was last
 * told, as one `newsletter.activity` wake. Counting an open, a click or an
 * unsubscribe enqueues the job, one per campaign per ten minutes; everything
 * from there to a running agent is here, in one transaction under the
 * campaign's row lock:
 *
 * - **The cursor is the dedupe.** `followUpCursorAt` moves to the newest
 *   activity read, in the transaction that wrote the wake, so a second job
 *   finds nothing after it and fires nothing. The wake's own key is the job
 *   that looked: a job the queue hands out twice is one delivery.
 * - **It moves only when the agent was told** — a run started, queued behind
 *   another, or its payload folded into a kickoff still waiting. With no agent,
 *   no live trigger or a wake limit reached it stays, and the next wake covers
 *   the same activity and whatever came after.
 * - **A wake the limit refused is tried again by itself**, an hour on: a
 *   campaign that has gone quiet enqueues nothing more, and its last clicks
 *   would otherwise never be told.
 */

/** When a wake the limit refused is tried again: the hour's limit has moved on by then. */
export const NEWSLETTER_FOLLOW_UP_LIMITED_RETRY_MS = 60 * 60 * 1000
const TRANSACTION = { maxWait: 10_000, timeout: 30_000 } as const

export type NewsletterFollowUpOutcome =
  /** Nothing to say or nobody to say it to; the cursor stayed. */
  | { kind: 'nothing'; reason: 'no_campaign' | 'no_agent' | 'no_activity' }
  /** The agent was not woken; the cursor stayed, so the next wake covers this. */
  | { kind: 'not_told'; reason: string }
  | { kind: 'told'; agentId: string; until: Date; fired: Extract<InternalEventFireOutcome, { kind: 'fired' }> }

type Tx = Prisma.TransactionClient

type RecipientRow = {
  id: string
  name: string
  email: string
  authorityId: string
  providerRecordId: string
}

const RECIPIENT = { id: true, name: true, email: true, authorityId: true, providerRecordId: true } as const
const TOLD = new Set(['started', 'pended', 'folded'])

/**
 * How long activity rests before a job reads it. A moment is stamped when its
 * transaction starts and seen when it commits; a job that read up to "now"
 * could move the cursor past an open stamped a moment earlier that committed a
 * moment later, and that open would be in no wake. Reading only up to this far
 * back leaves every transaction time to commit, and what is newer is read by
 * the next job (`NEWSLETTER_FOLLOW_UP_SETTLE_MS` after this one at the latest).
 */
export const NEWSLETTER_FOLLOW_UP_SETTLE_MS = 30_000

/** The window: after the cursor (or ever, when nobody was told yet), up to the settled ceiling. */
type Window = { ceiling: Date; since: Date | null }

const after = ({ ceiling, since }: Window) => ({ ...(since ? { gt: since } : { not: null }), lte: ceiling })

/** Not in this window: never, at the cursor or before it, or too new to read yet. */
const quiet = (
  field: 'lastClickedAt' | 'unsubscribedAt',
  { ceiling, since }: Window,
): Prisma.NewsletterRecipientWhereInput => ({
  OR: [{ [field]: null }, ...(since ? [{ [field]: { lte: since } }] : []), { [field]: { gt: ceiling } }],
})

/** The campaign's follow-up agent while it is still a live agent of the campaign's team. */
const effectiveAgent = async (
  tx: Tx,
  campaign: { agentId: string | null; listId: string | null; organizationId: string; teamId: string },
): Promise<string | null> => {
  const [forList, settings] = await Promise.all([
    campaign.listId
      ? tx.newsletterListAgent.findFirst({
        where: { listId: campaign.listId, teamId: campaign.teamId }, select: { agentId: true },
      })
      : null,
    tx.newsletterSettings.findUnique({ where: { teamId: campaign.teamId }, select: { defaultAgentId: true } }),
  ])
  const chosen = newsletterEffectiveAgent(campaign, {
    byList: campaign.listId && forList ? { [campaign.listId]: forList.agentId } : {},
    defaultAgentId: settings?.defaultAgentId ?? null,
  })
  if (!chosen) return null
  const agent = await tx.agent.findFirst({
    where: {
      id: chosen.agentId, organizationId: campaign.organizationId, teamId: campaign.teamId, deletedAt: null,
    },
    select: { id: true },
  })
  return agent?.id ?? null
}

/** The clicked links' labels and addresses, from the table fixed when the send was admitted. */
const linkTable = (sendContext: unknown): ReadonlyArray<{ label: string; url: string }> => {
  const parsed = NewsletterSendContextSchema.safeParse(sendContext)
  return parsed.success ? parsed.data.links : []
}

const readActivity = async (
  tx: Tx,
  campaign: { id: string; name: string; subject: string; listId: string | null; sendContext: unknown
    followUpCursorAt: Date | null },
  ceiling: Date,
): Promise<NewsletterActivityRead | null> => {
  const since = campaign.followUpCursorAt
  const window: Window = { ceiling, since }
  const campaignId = campaign.id
  const clickedWhere = { campaignId, lastClickedAt: after(window) }
  const leftWhere = { campaignId, unsubscribedAt: after(window) }
  const clickedInWindow = { ...(since ? { gt: since } : {}), lte: ceiling }
  const openedWhere = {
    campaignId, lastOpenedAt: after(window), AND: [quiet('lastClickedAt', window), quiet('unsubscribedAt', window)],
  }
  const newest = await tx.newsletterRecipient.aggregate({
    where: { campaignId, OR: [{ lastOpenedAt: after(window) }, clickedWhere, leftWhere] },
    _max: { lastOpenedAt: true, lastClickedAt: true, unsubscribedAt: true },
  })
  // Only moments in the window: a person who clicked today may have opened before the cursor.
  const moments = [newest._max.lastOpenedAt, newest._max.lastClickedAt, newest._max.unsubscribedAt]
    .filter((moment): moment is Date => moment !== null && (since === null || moment > since) && moment <= ceiling)
  if (moments.length === 0) return null
  const until = new Date(Math.max(...moments.map((moment) => moment.getTime())))

  const [counts, clicked, opened, leavers, list, linkClicks] = await Promise.all([
    Promise.all([
      tx.newsletterRecipient.count({ where: clickedWhere }),
      tx.newsletterRecipient.count({ where: openedWhere }),
      tx.newsletterRecipient.count({ where: leftWhere }),
    ]),
    tx.newsletterRecipient.findMany({
      where: clickedWhere, orderBy: [{ lastClickedAt: 'desc' }, { id: 'asc' }],
      take: NEWSLETTER_ACTIVITY_BOUNDS.clicked, select: RECIPIENT,
    }),
    tx.newsletterRecipient.findMany({
      where: openedWhere, orderBy: [{ lastOpenedAt: 'desc' }, { id: 'asc' }],
      take: NEWSLETTER_ACTIVITY_BOUNDS.opened, select: RECIPIENT,
    }),
    tx.newsletterRecipient.findMany({
      where: leftWhere, orderBy: [{ unsubscribedAt: 'desc' }, { id: 'asc' }],
      take: NEWSLETTER_ACTIVITY_BOUNDS.unsubscribed,
      select: { ...RECIPIENT, unsubscribeScope: true, unsubscribeReason: true },
    }),
    campaign.listId
      ? tx.commsContactList.findUnique({ where: { id: campaign.listId }, select: { name: true } })
      : null,
    tx.newsletterEvent.groupBy({
      by: ['linkIndex'],
      where: { campaignId, kind: 'click', linkIndex: { not: null }, occurredAt: clickedInWindow },
      _count: { _all: true },
    }),
  ])
  const table = linkTable(campaign.sendContext)
  const links = linkClicks
    .flatMap((row) => {
      const place = row.linkIndex
      const link = place === null ? undefined : table[place]
      return place !== null && link ? [{ link: place, label: link.label, url: link.url, clicks: row._count._all }] : []
    })
    .sort((left, right) => right.clicks - left.clicks || left.link - right.link)

  const [clicksByPerson, authorities] = await Promise.all([
    clicked.length === 0 ? [] : tx.newsletterEvent.groupBy({
      by: ['recipientId', 'linkIndex'],
      where: {
        campaignId, kind: 'click', linkIndex: { not: null }, recipientId: { in: clicked.map((row) => row.id) },
        occurredAt: clickedInWindow,
      },
    }),
    tx.commsCrmAuthority.findMany({
      where: { id: { in: [...new Set([...clicked, ...opened, ...leavers].map((row) => row.authorityId))] } },
      select: { id: true, provider: true },
    }),
  ])
  const providerOf = new Map(authorities.map((authority) => [authority.id, authority.provider]))
  const person = (row: RecipientRow): NewsletterActivityPerson => {
    const provider = providerOf.get(row.authorityId)
    return {
      recipientId: row.id,
      name: row.name,
      email: row.email,
      record: provider ? { provider, recordId: row.providerRecordId } : null,
    }
  }
  return {
    campaign: { id: campaign.id, name: campaign.name, subject: campaign.subject, list: list?.name ?? null },
    since,
    until,
    counts: { clicked: counts[0], opened: counts[1], unsubscribed: counts[2] },
    links,
    clicked: clicked.map((row) => ({
      ...person(row),
      links: clicksByPerson
        .flatMap((click) => (click.recipientId === row.id && click.linkIndex !== null ? [click.linkIndex] : []))
        .sort((left, right) => left - right),
    })),
    opened: opened.map(person),
    unsubscribed: leavers.map((row) => {
      const scope = NewsletterUnsubscribeScopeSchema.safeParse(row.unsubscribeScope)
      const reason = NewsletterUnsubscribeReasonSchema.safeParse(row.unsubscribeReason)
      return { ...person(row), scope: scope.success ? scope.data : 'list', reason: reason.success ? reason.data : null }
    }),
  }
}

/**
 * Activity newer than the ceiling is left for later, and the job it enqueued
 * may be this one; a job of its own reads it once it has settled.
 */
const readAgainOnceSettled = async (tx: Tx, campaignId: string, ceiling: Date): Promise<void> => {
  const newer = await tx.newsletterRecipient.count({
    where: {
      campaignId,
      OR: [{ lastOpenedAt: { gt: ceiling } }, { lastClickedAt: { gt: ceiling } }, { unsubscribedAt: { gt: ceiling } }],
    },
  })
  if (newer === 0) return
  await enqueueQueueJob(tx, {
    topic: NEWSLETTER_FOLLOW_UP_TOPIC,
    payload: { campaignId },
    delayMs: NEWSLETTER_FOLLOW_UP_SETTLE_MS * 2,
    idempotencyKey: [
      'newsletter-follow-up:settled', campaignId, Math.floor(ceiling.getTime() / NEWSLETTER_FOLLOW_UP_SETTLE_MS),
    ].join(':'),
  })
}

/**
 * One job's look at its campaign. The cursor is set from what was read, never
 * from this clock, so a worker whose clock runs ahead cannot move it past an
 * open it has not seen.
 */
export const tellNewsletterFollowUp = (
  prisma: PrismaClient,
  job: NewsletterFollowUpJob & { jobId: string },
  now: Date = new Date(),
): Promise<NewsletterFollowUpOutcome> => prisma.$transaction(async (tx): Promise<NewsletterFollowUpOutcome> => {
  // The claim: two jobs for one campaign read its cursor one after the other.
  const locked = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT "id" FROM "newsletter_campaigns" WHERE "id" = ${job.campaignId}::uuid FOR UPDATE`,
  )
  if (locked.length === 0) return { kind: 'nothing', reason: 'no_campaign' }
  const campaign = await tx.newsletterCampaign.findUniqueOrThrow({
    where: { id: job.campaignId },
    select: {
      id: true, organizationId: true, teamId: true, name: true, subject: true, listId: true, agentId: true,
      sendContext: true, followUpCursorAt: true, updatedAt: true,
    },
  })
  const agentId = await effectiveAgent(tx, campaign)
  if (!agentId) return { kind: 'nothing', reason: 'no_agent' }
  const ceiling = new Date(now.getTime() - NEWSLETTER_FOLLOW_UP_SETTLE_MS)
  await readAgainOnceSettled(tx, campaign.id, ceiling)
  const read = await readActivity(tx, campaign, ceiling)
  if (!read) return { kind: 'nothing', reason: 'no_activity' }

  const fired = await fireInternalEvent(tx, {
    event: NEWSLETTER_ACTIVITY_EVENT,
    organizationId: campaign.organizationId,
    scope: null,
    subject: { key: campaign.id, label: campaign.name },
    dedupeKey: `${campaign.id}:${job.jobId}`,
    payload: buildNewsletterActivityPayload(read),
    summary: newsletterActivitySummary(read),
    agentId,
    now,
  })
  if (fired.kind === 'no_trigger') return { kind: 'not_told', reason: 'no_trigger' }
  if (fired.deliveries.some((delivery) => TOLD.has(delivery.outcome))) {
    await tx.newsletterCampaign.update({
      where: { id: campaign.id },
      // Telling the agent is not an edit: the campaign keeps the day it was last changed.
      data: { followUpCursorAt: read.until, updatedAt: campaign.updatedAt },
    })
    return { kind: 'told', agentId, until: read.until, fired }
  }
  const refused = fired.deliveries.find((delivery) => delivery.outcome === 'skipped')
  if (refused?.skipReason === INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON) {
    await enqueueQueueJob(tx, {
      topic: NEWSLETTER_FOLLOW_UP_TOPIC,
      payload: { campaignId: campaign.id },
      delayMs: NEWSLETTER_FOLLOW_UP_LIMITED_RETRY_MS,
      idempotencyKey: [
        'newsletter-follow-up:limited', campaign.id, Math.floor(now.getTime() / NEWSLETTER_FOLLOW_UP_LIMITED_RETRY_MS),
      ].join(':'),
    })
  }
  return { kind: 'not_told', reason: refused?.skipReason ?? 'duplicate' }
}, TRANSACTION)
