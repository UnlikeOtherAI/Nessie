import { Prisma, type PrismaClient } from '@prisma/client'
import {
  NewsletterPauseReasonSchema,
  NewsletterSendContextSchema,
  type NewsletterCampaign,
  type NewsletterCampaignStatus,
  type NewsletterCampaignSummary,
  type NewsletterEmailDocument,
  type NewsletterSendContext,
} from '@nessie/schemas'

import { newsletterCampaignNotFound, type NewsletterScope, type NewsletterTeamScope } from './newsletter-errors.js'

/**
 * A campaign as its team reads it (docs/standards/newsletter.md → "Words"),
 * and the one way a campaign row is found: by its id inside the caller's
 * team, so another team's campaign answers exactly as a missing one does.
 */

export type NewsletterDb = PrismaClient | Prisma.TransactionClient

export const newsletterCampaignInclude = {
  sender: { select: { address: true, id: true, label: true, teamId: true } },
} satisfies Prisma.NewsletterCampaignInclude

export type NewsletterCampaignRow = Prisma.NewsletterCampaignGetPayload<{
  include: typeof newsletterCampaignInclude
}>

/** A row without its email: what the lists read, where the email is megabytes nobody looks at. */
export type NewsletterCampaignSummaryRow = Omit<NewsletterCampaignRow,
  'audienceProgress' | 'content' | 'sendContext' | 'sendActorContext'>

const iso = (value: Date | null): string | null => value?.toISOString() ?? null

/** Paused only while the wait lasts: after `until` the worker has resumed, or is about to. */
const pauseOf = (row: NewsletterCampaignSummaryRow, now: Date): NewsletterCampaignSummary['paused'] => {
  const reason = NewsletterPauseReasonSchema.safeParse(row.pauseReason)
  if (row.status !== 'sending' || !row.pausedUntil || row.pausedUntil <= now || !reason.success) return null
  return { reason: reason.data, until: row.pausedUntil.toISOString() }
}

export const newsletterCampaignSummary = (
  row: NewsletterCampaignSummaryRow,
  hasContent: boolean,
  now: Date = new Date(),
): NewsletterCampaignSummary => ({
  agentId: row.agentId,
  completedAt: iso(row.completedAt),
  contentRevision: row.contentRevision,
  counts: row.status === 'draft' ? null : {
    bounced: row.bouncedCount,
    clicked: row.clickedCount,
    failed: row.failedCount,
    opened: row.openedCount,
    recipients: row.recipientCount,
    sent: row.sentCount,
    unsubscribedAll: row.unsubscribedAllCount,
    unsubscribedList: row.unsubscribedListCount,
  },
  createdAt: row.createdAt.toISOString(),
  fromName: row.fromName,
  hasContent,
  id: row.id,
  listId: row.listId,
  name: row.name,
  paused: pauseOf(row, now),
  previewText: row.previewText,
  resend: row.resendOfId
    ? { newPeople: row.resendNewPeople, of: row.resendOfId, unopened: row.resendUnopened }
    : null,
  scheduledFor: iso(row.scheduledFor),
  // A mailbox that left the team is no longer this campaign's to send through.
  sender: row.sender && row.sender.teamId === row.teamId
    ? { address: row.sender.address, connectionId: row.sender.id, label: row.sender.label }
    : null,
  sentAt: iso(row.sentAt),
  status: row.status as NewsletterCampaignStatus,
  subject: row.subject,
  updatedAt: row.updatedAt.toISOString(),
})

/** The stored email. It was parsed and reduced on its way in (`prepareNewsletterContent`). */
export const newsletterCampaignContent = (row: Pick<NewsletterCampaignRow, 'content'>): NewsletterEmailDocument =>
  row.content as unknown as NewsletterEmailDocument

export const newsletterCampaignSendContext = (
  row: Pick<NewsletterCampaignRow, 'sendContext'>,
): NewsletterSendContext | null => {
  const parsed = NewsletterSendContextSchema.safeParse(row.sendContext)
  return parsed.success ? parsed.data : null
}

export const newsletterCampaignView = (row: NewsletterCampaignRow, now: Date = new Date()): NewsletterCampaign => {
  const content = newsletterCampaignContent(row)
  return {
    ...newsletterCampaignSummary(row, content.content.length > 0, now),
    content,
    sendContext: newsletterCampaignSendContext(row),
  }
}

export const newsletterCampaignWhere = (
  scope: NewsletterTeamScope,
  id: string,
): Prisma.NewsletterCampaignWhereInput => ({
  id,
  organizationId: scope.organizationId,
  teamId: scope.teamId,
})

export const loadNewsletterCampaign = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  id: string,
): Promise<NewsletterCampaignRow> => {
  const row = await db.newsletterCampaign.findFirst({
    where: newsletterCampaignWhere(scope, id),
    include: newsletterCampaignInclude,
  })
  if (!row) throw newsletterCampaignNotFound()
  return row
}

/**
 * The campaign with its row held for the transaction. Everything that moves a
 * campaign between states — a send, a schedule, an edit that drops the
 * audience — reads it this way, so two of them never act on the same draft.
 */
export const lockNewsletterCampaign = async (
  tx: Prisma.TransactionClient,
  scope: NewsletterScope,
  id: string,
): Promise<NewsletterCampaignRow> => {
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM newsletter_campaigns
     WHERE id = ${id}::uuid
       AND organization_id = ${scope.organizationId}::uuid
       AND team_id = ${scope.teamId}::uuid
       FOR UPDATE
  `)
  return loadNewsletterCampaign(tx, scope, id)
}
