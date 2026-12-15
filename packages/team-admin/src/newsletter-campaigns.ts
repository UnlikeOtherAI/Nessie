import { Prisma, type PrismaClient } from '@prisma/client'
import { NEWSLETTER_CONTENT_EDIT_CALLS } from '@nessie/runtime'
import {
  emptyNewsletterDocument,
  runNewsletterDesignerCall,
  type NewsletterCampaign,
  type NewsletterCampaignCreate,
  type NewsletterCampaignStart,
  type NewsletterCampaignSummary,
  type NewsletterCampaignUpdate,
  type NewsletterDesignerState,
  type NewsletterEmailDocument,
  type NewsletterResend,
} from '@nessie/schemas'

import { findNewsletterPictures } from './newsletter-assets.js'
import { resetNewsletterAudience } from './newsletter-audience.js'
import {
  loadNewsletterCampaign,
  lockNewsletterCampaign,
  newsletterCampaignContent,
  newsletterCampaignInclude,
  newsletterCampaignSummary,
  newsletterCampaignView,
  newsletterCampaignWhere,
  type NewsletterCampaignRow,
  type NewsletterDb,
} from './newsletter-campaign-view.js'
import {
  NewsletterError,
  newsletterCampaignNotFound,
  type NewsletterScope,
  type NewsletterTeamScope,
} from './newsletter-errors.js'
import { prepareNewsletterContent } from './newsletter-sanitize.js'
import { chooseNewsletterFollowUpAgent } from './newsletter-follow-up.js'
import { findNewsletterSender, requireNewsletterSender } from './newsletter-senders.js'

/**
 * A team's campaigns (docs/standards/newsletter.md → "Words"). Every member of
 * the team reads and writes every campaign of it. A draft is edited freely;
 * once a campaign is scheduled or sent it is the record of what went out, and
 * only its name and who follows up may still change.
 */

const stored = (content: NewsletterEmailDocument): Prisma.InputJsonValue => content as unknown as Prisma.InputJsonValue

const notDraft = (): NewsletterError =>
  new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft can be changed this way')

/** The list, when it is one of this team's: another team's answers exactly as a missing one. */
export const requireNewsletterList = async (
  db: NewsletterDb,
  scope: NewsletterScope,
  listId: string,
): Promise<void> => {
  const list = await db.commsContactList.findFirst({
    where: { id: listId, organizationId: scope.organizationId, teamId: scope.teamId },
    select: { id: true },
  })
  if (!list) throw new NewsletterError('NEWSLETTER_LIST_NOT_FOUND', 'Contact list not found')
}

/** Every campaign of the team, newest first, without its email. */
export const listNewsletterCampaigns = async (
  db: NewsletterDb,
  scope: NewsletterScope,
): Promise<NewsletterCampaignSummary[]> => {
  const where = { organizationId: scope.organizationId, teamId: scope.teamId }
  const [rows, written] = await Promise.all([
    db.newsletterCampaign.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      omit: { audienceProgress: true, content: true, sendContext: true },
      include: newsletterCampaignInclude,
    }),
    // Whether an email has any block, asked of the database so the emails stay there.
    db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM newsletter_campaigns
       WHERE organization_id = ${scope.organizationId}::uuid
         AND team_id = ${scope.teamId}::uuid
         AND jsonb_array_length(content->'content') > 0
    `),
  ])
  const withContent = new Set(written.map((row) => row.id))
  const now = new Date()
  return rows.map((row) => newsletterCampaignSummary(row, withContent.has(row.id), now))
}

export const readNewsletterCampaign = async (
  db: NewsletterDb,
  scope: NewsletterTeamScope,
  id: string,
): Promise<NewsletterCampaign> => newsletterCampaignView(await loadNewsletterCampaign(db, scope, id))

/** The email a new campaign starts from; a saved design or another campaign's is the team's own. */
const startingContent = async (
  db: NewsletterDb,
  scope: NewsletterScope,
  start: NewsletterCampaignStart,
): Promise<NewsletterEmailDocument> => {
  if (start.kind === 'blank') return emptyNewsletterDocument()
  if (start.kind === 'content') return prepareNewsletterContent(start.content)
  if (start.kind === 'template') {
    const template = await db.newsletterTemplate.findFirst({
      where: { id: start.templateId, organizationId: scope.organizationId, teamId: scope.teamId },
      select: { content: true },
    })
    if (!template) throw new NewsletterError('NEWSLETTER_TEMPLATE_NOT_FOUND', 'Template not found')
    return prepareNewsletterContent(template.content)
  }
  return prepareNewsletterContent(newsletterCampaignContent(await loadNewsletterCampaign(db, scope, start.campaignId)))
}

/**
 * Who a new campaign is from: whoever the team's last one was from, since a
 * team mostly sends from one mailbox under one name. The name is the team's;
 * the mailbox comes along only when the person starting the campaign may send
 * from it. A new signup form takes its mailbox the same way.
 */
export const newsletterLastFrom = async (
  db: NewsletterDb,
  scope: NewsletterScope,
): Promise<{ fromName?: string; senderConnectionId?: string }> => {
  const last = await db.newsletterCampaign.findFirst({
    where: { organizationId: scope.organizationId, teamId: scope.teamId, senderConnectionId: { not: null } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { fromName: true, senderConnectionId: true },
  })
  if (!last?.senderConnectionId) return {}
  const usable = await findNewsletterSender(db, scope, last.senderConnectionId)
  return { fromName: last.fromName, ...(usable ? { senderConnectionId: last.senderConnectionId } : {}) }
}

export const createNewsletterCampaign = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  input: NewsletterCampaignCreate,
): Promise<NewsletterCampaign> => {
  if (input.listId) await requireNewsletterList(prisma, scope, input.listId)
  const [content, from] = await Promise.all([
    startingContent(prisma, scope, input.start), newsletterLastFrom(prisma, scope),
  ])
  return newsletterCampaignView(await prisma.newsletterCampaign.create({
    data: {
      ...from,
      content: stored(content),
      createdByUserId: scope.userId,
      listId: input.listId,
      name: input.name,
      organizationId: scope.organizationId,
      teamId: scope.teamId,
    },
    include: newsletterCampaignInclude,
  }))
}

const DRAFT_ONLY = ['fromName', 'listId', 'previewText', 'senderConnectionId', 'subject'] as const

/**
 * Changes a campaign's own fields. A new list is a new audience, so the one
 * worked out for the old list is dropped with it.
 */
export const updateNewsletterCampaign = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
  patch: NewsletterCampaignUpdate,
): Promise<NewsletterCampaign> => prisma.$transaction(async (tx) => {
  const campaign = await lockNewsletterCampaign(tx, scope, id)
  if (campaign.status !== 'draft' && DRAFT_ONLY.some((field) => patch[field] !== undefined)) throw notDraft()
  if (patch.agentId && patch.agentId !== campaign.agentId) await chooseNewsletterFollowUpAgent(tx, scope, patch.agentId)
  if (patch.senderConnectionId && patch.senderConnectionId !== campaign.senderConnectionId) {
    await requireNewsletterSender(tx, scope, patch.senderConnectionId)
  }
  const listChanged = patch.listId !== undefined && patch.listId !== campaign.listId
  if (listChanged && campaign.resendOfId) {
    throw new NewsletterError('VALIDATION_ERROR', 'A resend goes to the list of the campaign it re-sends')
  }
  if (listChanged && patch.listId) await requireNewsletterList(tx, scope, patch.listId)
  if (listChanged) await resetNewsletterAudience(tx, campaign.id)
  return newsletterCampaignView(await tx.newsletterCampaign.update({
    where: { id: campaign.id },
    data: {
      ...(patch.agentId !== undefined ? { agentId: patch.agentId } : {}),
      ...(patch.fromName !== undefined ? { fromName: patch.fromName } : {}),
      ...(patch.listId !== undefined ? { listId: patch.listId } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.previewText !== undefined ? { previewText: patch.previewText } : {}),
      ...(patch.senderConnectionId !== undefined ? { senderConnectionId: patch.senderConnectionId } : {}),
      ...(patch.subject !== undefined ? { subject: patch.subject } : {}),
    },
    include: newsletterCampaignInclude,
  }))
})

/**
 * Writes the whole email over the revision the writer last read. The write is
 * one conditional update, so of two people saving over the same revision one
 * is told to reload, and a campaign admitted meanwhile keeps the email it was
 * admitted with.
 */
export const writeNewsletterContent = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
  input: { baseRevision: number; content: unknown },
): Promise<{ contentRevision: number }> => {
  const content = prepareNewsletterContent(input.content)
  const written = await prisma.newsletterCampaign.updateMany({
    where: { ...newsletterCampaignWhere(scope, id), contentRevision: input.baseRevision, status: 'draft' },
    data: { content: stored(content), contentRevision: { increment: 1 } },
  })
  if (written.count === 1) return { contentRevision: input.baseRevision + 1 }
  const current = await prisma.newsletterCampaign.findFirst({
    where: newsletterCampaignWhere(scope, id),
    select: { contentRevision: true, status: true },
  })
  if (!current) throw newsletterCampaignNotFound()
  if (current.status !== 'draft') throw notDraft()
  throw new NewsletterError('NEWSLETTER_CONTENT_CONFLICT', 'The email changed since it was opened; reload it', {
    contentRevision: current.contentRevision,
  })
}

/**
 * A draft's email started again from a saved template or another campaign's
 * email, as Write the email starts one on a draft that exists: the starting
 * point New campaign takes, written over the revision read.
 */
export const startNewsletterContent = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
  input: { baseRevision: number; start: Extract<NewsletterCampaignStart, { kind: 'template' | 'campaign' }> },
): Promise<{ contentRevision: number }> => writeNewsletterContent(prisma, scope, id, {
  baseRevision: input.baseRevision, content: await startingContent(prisma, scope, input.start),
})

/** A draft goes for good, with whatever audience was worked out for it. */
export const deleteNewsletterCampaign = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
): Promise<void> => {
  const deleted = await prisma.newsletterCampaign.deleteMany({
    where: { ...newsletterCampaignWhere(scope, id), status: 'draft' },
  })
  if (deleted.count === 1) return
  await loadNewsletterCampaign(prisma, scope, id)
  throw notDraft()
}

/** What a copy of a campaign carries over: the email and how it is addressed, never its audience or outcome. */
const carriedOver = async (
  db: NewsletterDb,
  scope: NewsletterScope,
  source: NewsletterCampaignRow,
): Promise<Pick<Prisma.NewsletterCampaignUncheckedCreateInput,
  'content' | 'fromName' | 'listId' | 'previewText' | 'senderConnectionId'>> => ({
  content: stored(prepareNewsletterContent(newsletterCampaignContent(source))),
  fromName: source.fromName,
  listId: source.listId,
  previewText: source.previewText,
  // Kept only while this person may still send through it: a draft never names a mailbox its writer cannot use.
  senderConnectionId: source.senderConnectionId
    && await findNewsletterSender(db, scope, source.senderConnectionId) ? source.senderConnectionId : null,
})

/** A new draft with the same email, subject, sender and list. */
export const duplicateNewsletterCampaign = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
  name: string,
): Promise<NewsletterCampaign> => {
  const source = await loadNewsletterCampaign(prisma, scope, id)
  return newsletterCampaignView(await prisma.newsletterCampaign.create({
    data: {
      ...await carriedOver(prisma, scope, source),
      createdByUserId: scope.userId,
      name,
      organizationId: scope.organizationId,
      subject: source.subject,
      teamId: scope.teamId,
    },
    include: newsletterCampaignInclude,
  }))
}

/**
 * A new draft naming the sent campaign it re-sends, for the people that one
 * missed. It is a campaign like any other from here: its audience is worked
 * out from the choice it carries, and it is sent or scheduled by a person.
 */
export const createNewsletterResend = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
  choice: NewsletterResend,
): Promise<NewsletterCampaign> => {
  const source = await loadNewsletterCampaign(prisma, scope, id)
  if (source.status !== 'sent') {
    throw new NewsletterError('NEWSLETTER_NOT_SENT', 'Only a campaign that has been sent can be sent again')
  }
  // The footer's "this list" and the people who joined since are both the original's list.
  if (!source.listId) throw new NewsletterError('NEWSLETTER_LIST_NOT_FOUND', 'The list this campaign went to is gone')
  return newsletterCampaignView(await prisma.newsletterCampaign.create({
    data: {
      ...await carriedOver(prisma, scope, source),
      createdByUserId: scope.userId,
      name: source.name,
      organizationId: scope.organizationId,
      resendNewPeople: choice.newPeople,
      resendOfId: source.id,
      resendUnopened: choice.unopened,
      subject: choice.subject,
      teamId: scope.teamId,
    },
    include: newsletterCampaignInclude,
  }))
}

/*
 * A draft's email changed one thing at a time, as the designer beside the
 * canvas changes it (docs/standards/newsletter.md → "Agents"): each call is
 * resolved and made by the designer's own function on the email as it is
 * stored, in order, and the result is written by the content route's write
 * over the revision read. One refused call writes nothing.
 */

const PICTURE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Every picture id a value names at any depth: a Picture's, a Hero's, a Gallery's or a Products grid's items. */
export const newsletterPictureIdsIn = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(newsletterPictureIdsIn)
  if (!value || typeof value !== 'object') return []
  const block = value as Record<string, unknown>
  const id = block['pictureId']
  const own = typeof id === 'string' && PICTURE_ID.test(id) ? [id] : []
  return [...own, ...Object.values(block).flatMap(newsletterPictureIdsIn)]
}

export type NewsletterContentEditCall = { arguments: Record<string, unknown>; name: string }

export type NewsletterContentEdited = {
  campaign: NewsletterCampaign
  contentRevision: number
  /** What each call said it did, in order. */
  notes: string[]
  /** The subject and preview text the calls changed, for the campaign's own update. */
  meta: { previewText?: string; subject?: string }
}

const sameDocument = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export const editNewsletterContent = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
  input: { baseRevision: number; calls: readonly NewsletterContentEditCall[] },
): Promise<NewsletterContentEdited> => {
  const campaign = await readNewsletterCampaign(prisma, scope, id)
  if (campaign.status !== 'draft') throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft can be changed this way')
  // The calls name blocks of the email read at that revision; on a newer one they would mean something else.
  if (campaign.contentRevision !== input.baseRevision) {
    throw new NewsletterError('NEWSLETTER_CONTENT_CONFLICT', 'The email changed since it was opened; reload it', {
      contentRevision: campaign.contentRevision,
    })
  }
  const pictures = await findNewsletterPictures(prisma, scope, [...new Set(newsletterPictureIdsIn(input.calls))])
  const before: NewsletterDesignerState = {
    document: campaign.content, previewText: campaign.previewText, subject: campaign.subject,
  }
  let state = before
  const notes: string[] = []
  for (const [index, call] of input.calls.entries()) {
    const which = `call ${index + 1} (${call.name})`
    if (!(NEWSLETTER_CONTENT_EDIT_CALLS as readonly string[]).includes(call.name)) {
      throw new NewsletterError('VALIDATION_ERROR', `${which} is not one of ${NEWSLETTER_CONTENT_EDIT_CALLS.join(', ')}; `
        + 'nothing was written')
    }
    const made = runNewsletterDesignerCall(call.name, call.arguments, state, { pictureIds: new Set(pictures.keys()) })
    if (!made.ok) throw new NewsletterError('VALIDATION_ERROR', `${which} was refused, so nothing was written: ${made.reason}`)
    state = made.state
    notes.push(made.note)
  }
  const written = sameDocument(state.document, before.document) ? { contentRevision: campaign.contentRevision }
    : await writeNewsletterContent(prisma, scope, id, { baseRevision: input.baseRevision, content: state.document })
  return {
    campaign,
    contentRevision: written.contentRevision,
    meta: {
      ...(state.subject !== before.subject ? { subject: state.subject } : {}),
      ...(state.previewText !== before.previewText ? { previewText: state.previewText } : {}),
    },
    notes,
  }
}
