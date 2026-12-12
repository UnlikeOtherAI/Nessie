import {
  NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_LIST_TOOL_ID,
  NEWSLETTER_CAMPAIGN_READ_TOOL_ID,
  NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID,
  NEWSLETTER_CONTENT_SET_TOOL_ID,
  NEWSLETTER_RECIPIENTS_READ_TOOL_ID,
  NEWSLETTER_REPORT_READ_TOOL_ID,
  NEWSLETTER_TEMPLATE_LIST_TOOL_ID,
  NEWSLETTER_TEMPLATE_SAVE_TOOL_ID,
} from '@nessie/runtime'
import {
  NEWSLETTER_CAMPAIGN_STATUSES,
  NewsletterCampaignCreateSchema,
  NewsletterCampaignUpdateSchema,
  NewsletterRecipientQuerySchema,
  NewsletterTemplateCreateSchema,
  newsletterCampaignMatches,
  runNewsletterDesignerCall,
  sortNewsletterCampaigns,
  type NewsletterCampaignStart,
} from '@nessie/schemas'
import {
  NewsletterError,
  createNewsletterCampaign,
  ensureDeepCrmTeamLink,
  findNewsletterPictures,
  listNewsletterCampaigns,
  listNewsletterRecipients,
  listNewsletterTemplates,
  newsletterPictureIdsIn,
  readNewsletterCampaign,
  readNewsletterChoices,
  readNewsletterReport,
  saveNewsletterTemplate,
  updateNewsletterCampaign,
  writeNewsletterContent,
  type NewsletterScope,
  type NewsletterTeamScope,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitWorkerAuditEvent } from '../execute/policy.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import type { ActingMember } from './access.js'
import {
  assertNewsletterWriteDestination,
  resolveNewsletterPerson,
  resolveNewsletterRead,
  stampNewsletterRead,
} from './newsletter-access.js'
import {
  newsletterCampaignLine,
  newsletterCampaignText,
  newsletterChoicesText,
  newsletterNeedsLine,
  newsletterRecipientsText,
  newsletterReportText,
  newsletterTemplatesText,
} from './newsletter-lines.js'
import { NEWSLETTER_DESIGN_TOOL_RUNNERS } from './newsletter-design-tools.js'
import { NEWSLETTER_DRAFT_TOOL_RUNNERS } from './newsletter-draft-tools.js'
import { newsletterPicturesText, readNewsletterPicturesForRun } from './newsletter-pictures.js'
import { refuseNewsletter } from './newsletter-refusals.js'
import { result } from './ticket-context.js'

/*
 * The newsletter tools (`builtin-newsletter-tools.ts`,
 * docs/standards/newsletter.md → "Agents"). Each calls the `@nessie/team-admin`
 * function its route calls, as the person the run acts for, in the run's team
 * (`newsletter-access.ts`), and leaves the audit entry that route leaves.
 * What they refuse they refuse in sentences the model can act on
 * (`newsletter-refusals.ts`). None sends anything.
 */

const Id = z.string().uuid()

const ListInput = z.object({
  status: z.enum(NEWSLETTER_CAMPAIGN_STATUSES).optional(),
  q: z.string().max(200).optional(),
  cursor: z.string().regex(/^\d+$/).optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict()
const ReadInput = z.object({ campaignId: Id.optional() }).strict()
const CreateInput = z.object({
  name: z.string(),
  listId: Id.optional(),
  templateId: Id.optional(),
  fromCampaignId: Id.optional(),
}).strict()
const UpdateInput = z.object({ campaignId: Id }).passthrough()
const ContentInput = z.object({
  campaignId: Id,
  baseRevision: z.number().int().nonnegative(),
  blocks: z.array(z.unknown()),
  style: z.unknown().optional(),
}).strict()
const RecipientsInput = z.object({
  campaignId: Id.optional(),
  filter: z.unknown().optional(),
  q: z.unknown().optional(),
  cursor: z.unknown().optional(),
  limit: z.unknown().optional(),
}).strict()
const TemplateSaveInput = z.object({ campaignId: Id, name: z.string() }).strict()

type Audited = 'comms.newsletter.campaign_created' | 'comms.newsletter.campaign_updated' | 'comms.newsletter.template_saved'

/** The audit entry the route's own change leaves, as the person the run acts for. */
const audit = (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
  scope: NewsletterScope,
  entry: { action: Audited; resourceId: string; resourceType: string; metadata?: Record<string, unknown> },
): Promise<void> => emitWorkerAuditEvent(context.prisma, member.actorContext, {
  action: entry.action,
  metadata: { teamId: scope.teamId, agentId: context.agentId, ...entry.metadata },
  outcome: 'success',
  resourceId: entry.resourceId,
  resourceType: entry.resourceType,
  tenantOverride: { organizationId: scope.organizationId, teamId: scope.teamId },
})

const listNamesOf = async (
  context: BuiltinToolRuntimeContext,
  scope: NewsletterTeamScope,
): Promise<Map<string, string>> => new Map((await context.prisma.commsContactList.findMany({
  where: { organizationId: scope.organizationId, teamId: scope.teamId },
  select: { id: true, name: true },
})).map((list) => [list.id, list.name]))

const startOf = (args: z.infer<typeof CreateInput>): NewsletterCampaignStart => {
  if (args.templateId && args.fromCampaignId) throw new Error('Name one starting point: templateId or fromCampaignId.')
  if (args.templateId) return { kind: 'template', templateId: args.templateId }
  if (args.fromCampaignId) return { kind: 'campaign', campaignId: args.fromCampaignId }
  return { kind: 'blank' }
}

export const runNewsletterCampaignListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ListInput.parse(input)
  const { scope } = await resolveNewsletterPerson(context)
  stampNewsletterRead(context, scope)
  const [campaigns, choices] = await Promise.all([
    listNewsletterCampaigns(context.prisma, scope),
    readNewsletterChoices(context.prisma, scope),
  ])
  const listNames = new Map(choices.lists.map((list) => [list.id, list.name]))
  // The Home's own order and search: by when it went, is due or was last changed; a name or subject containing q.
  const shown = sortNewsletterCampaigns(campaigns.filter((campaign) => (!args.status
    || campaign.status === args.status) && newsletterCampaignMatches(campaign, args.q ?? '')))
  const start = Number(args.cursor ?? 0)
  const page = shown.slice(start, start + (args.limit ?? 25))
  const next = start + page.length
  return result(NEWSLETTER_CAMPAIGN_LIST_TOOL_ID, `${args.status ?? 'all'} q=${args.q ?? ''} cursor=${start}`, [
    '## Campaigns',
    ...(page.length > 0 ? page.map((campaign) => `- ${newsletterCampaignLine(campaign, listNames)}`) : ['None.']),
    ...(next < shown.length
      ? [`These are ${start + 1}–${next} of ${shown.length}; pass cursor=${next} for the next ones.`] : []),
    newsletterChoicesText(choices),
  ].join('\n'))
}

export const runNewsletterCampaignReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ReadInput.parse(input)
  const { campaignId, scope } = await resolveNewsletterRead(context, args.campaignId)
  try {
    const [campaign, pictures, listNames] = await Promise.all([
      readNewsletterCampaign(context.prisma, scope, campaignId),
      readNewsletterPicturesForRun(context, scope),
      listNamesOf(context, scope),
    ])
    return result(NEWSLETTER_CAMPAIGN_READ_TOOL_ID, `campaignId=${campaignId}`,
      newsletterCampaignText(campaign, { listNames, pictures: newsletterPicturesText(pictures) }))
  } catch (error) { return refuseNewsletter(error) }
}

export const runNewsletterCampaignCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = CreateInput.parse(input)
  const body = NewsletterCampaignCreateSchema.parse({
    listId: args.listId ?? null, name: args.name, start: startOf(args),
  })
  const { member, scope } = await resolveNewsletterPerson(context)
  await assertNewsletterWriteDestination(context, scope, NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID)
  stampNewsletterRead(context, scope)
  try {
    const campaign = await createNewsletterCampaign(context.prisma, scope, body)
    await audit(context, member, scope, {
      action: 'comms.newsletter.campaign_created', metadata: { start: body.start.kind },
      resourceId: campaign.id, resourceType: 'newsletter_campaign',
    })
    return result(NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID, `name=${campaign.name}`,
      `Created the draft ${newsletterCampaignLine(campaign, await listNamesOf(context, scope))} `
      + `contentRevision=${campaign.contentRevision}.`)
  } catch (error) { return refuseNewsletter(error) }
}

export const runNewsletterCampaignUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { campaignId, ...fields } = UpdateInput.parse(input)
  const patch = NewsletterCampaignUpdateSchema.parse(fields)
  const { member, scope } = await resolveNewsletterPerson(context)
  await assertNewsletterWriteDestination(context, scope, NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID)
  stampNewsletterRead(context, scope)
  try {
    const campaign = await updateNewsletterCampaign(context.prisma, scope, campaignId, patch)
    // Which fields, never what they said: a subject line is the team's own words.
    await audit(context, member, scope, {
      action: 'comms.newsletter.campaign_updated', metadata: { fields: Object.keys(patch).sort() },
      resourceId: campaign.id, resourceType: 'newsletter_campaign',
    })
    return result(NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID, `campaignId=${campaignId} ${Object.keys(patch).sort().join(',')}`,
      `Changed. ${newsletterCampaignLine(campaign, await listNamesOf(context, scope))}`)
  } catch (error) { return refuseNewsletter(error) }
}

/**
 * The whole email in the newsletter designer's own form, made as the designer
 * makes `email_set` on the email as it is stored — the same conversion, the
 * same checks, the same block ids — then written through the content route's
 * own write, which reduces its rich text and holds it to the revision read.
 */
export const runNewsletterContentSetTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ContentInput.parse(input)
  const { scope } = await resolveNewsletterPerson(context)
  await assertNewsletterWriteDestination(context, scope, NEWSLETTER_CONTENT_SET_TOOL_ID)
  stampNewsletterRead(context, scope)
  try {
    const campaign = await readNewsletterCampaign(context.prisma, scope, args.campaignId)
    if (campaign.status !== 'draft') {
      throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft can be changed this way')
    }
    // A picture is one of the team's newsletter pictures, asked of the folder, as the builder lists them.
    const pictureIds = [...new Set(newsletterPictureIdsIn(args.blocks))]
    const pictures = await findNewsletterPictures(context.prisma, scope, pictureIds)
    const made = runNewsletterDesignerCall('email_set', {
      blocks: args.blocks, ...(args.style === undefined ? {} : { style: args.style }),
    }, {
      document: campaign.content, previewText: campaign.previewText, subject: campaign.subject,
    }, { pictureIds: new Set(pictures.keys()) })
    if (!made.ok) throw new Error(`Not written: ${made.reason}`)
    const written = await writeNewsletterContent(context.prisma, scope, campaign.id, {
      baseRevision: args.baseRevision, content: made.state.document,
    })
    return result(NEWSLETTER_CONTENT_SET_TOOL_ID, `campaignId=${campaign.id} baseRevision=${args.baseRevision}`, [
      `Written: contentRevision=${written.contentRevision}. ${made.note}`,
      newsletterNeedsLine({ ...campaign, hasContent: made.state.document.content.length > 0 }),
    ].filter(Boolean).join(' '))
  } catch (error) { return refuseNewsletter(error, { baseRevision: args.baseRevision }) }
}

export const runNewsletterReportReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ReadInput.parse(input)
  const { campaignId, scope } = await resolveNewsletterRead(context, args.campaignId)
  try {
    // Who joined since is counted under the CRM the team's lists are read with now, linked as the route links it.
    const authority = await ensureDeepCrmTeamLink(context.prisma, context.actorContext, scope.teamId)
    const [campaign, report] = await Promise.all([
      readNewsletterCampaign(context.prisma, scope, campaignId),
      readNewsletterReport(context.prisma, scope, campaignId, authority?.id ?? null),
    ])
    return result(NEWSLETTER_REPORT_READ_TOOL_ID, `campaignId=${campaignId}`, newsletterReportText(campaign, report))
  } catch (error) { return refuseNewsletter(error) }
}

export const runNewsletterRecipientsReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { campaignId: named, ...query } = RecipientsInput.parse(input)
  // The route's own query, filtered by fact and paged by address.
  const parsed = NewsletterRecipientQuerySchema.parse(query)
  const { campaignId, scope } = await resolveNewsletterRead(context, named)
  try {
    const page = await listNewsletterRecipients(context.prisma, scope, campaignId, parsed)
    return result(NEWSLETTER_RECIPIENTS_READ_TOOL_ID, `campaignId=${campaignId} filter=${parsed.filter}`,
      newsletterRecipientsText(page))
  } catch (error) { return refuseNewsletter(error) }
}

export const runNewsletterTemplateListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  z.object({}).strict().parse(input)
  const { scope } = await resolveNewsletterPerson(context)
  stampNewsletterRead(context, scope)
  return result(NEWSLETTER_TEMPLATE_LIST_TOOL_ID, 'templates',
    newsletterTemplatesText(await listNewsletterTemplates(context.prisma, scope)))
}

export const runNewsletterTemplateSaveTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = TemplateSaveInput.parse(input)
  const { member, scope } = await resolveNewsletterPerson(context)
  await assertNewsletterWriteDestination(context, scope, NEWSLETTER_TEMPLATE_SAVE_TOOL_ID)
  stampNewsletterRead(context, scope)
  try {
    const campaign = await readNewsletterCampaign(context.prisma, scope, args.campaignId)
    const body = NewsletterTemplateCreateSchema.parse({ content: campaign.content, name: args.name })
    const template = await saveNewsletterTemplate(context.prisma, scope, body)
    await audit(context, member, scope, {
      action: 'comms.newsletter.template_saved', resourceId: template.id, resourceType: 'newsletter_template',
    })
    return result(NEWSLETTER_TEMPLATE_SAVE_TOOL_ID, `campaignId=${campaign.id}`,
      `Saved ${JSON.stringify(template.name)} as a template (templateId=${template.id}).`)
  } catch (error) { return refuseNewsletter(error) }
}

/** Dispatched by id, beside the other table-dispatched tools. */
export const NEWSLETTER_TOOL_RUNNERS: Readonly<Record<
  string,
  (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => Promise<ToolExecutionResult>
>> = {
  [NEWSLETTER_CAMPAIGN_LIST_TOOL_ID]: runNewsletterCampaignListTool,
  [NEWSLETTER_CAMPAIGN_READ_TOOL_ID]: runNewsletterCampaignReadTool,
  [NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID]: runNewsletterCampaignCreateTool,
  [NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID]: runNewsletterCampaignUpdateTool,
  [NEWSLETTER_CONTENT_SET_TOOL_ID]: runNewsletterContentSetTool,
  [NEWSLETTER_REPORT_READ_TOOL_ID]: runNewsletterReportReadTool,
  [NEWSLETTER_RECIPIENTS_READ_TOOL_ID]: runNewsletterRecipientsReadTool,
  [NEWSLETTER_TEMPLATE_LIST_TOOL_ID]: runNewsletterTemplateListTool,
  [NEWSLETTER_TEMPLATE_SAVE_TOOL_ID]: runNewsletterTemplateSaveTool,
  ...NEWSLETTER_DESIGN_TOOL_RUNNERS,
  ...NEWSLETTER_DRAFT_TOOL_RUNNERS,
}
