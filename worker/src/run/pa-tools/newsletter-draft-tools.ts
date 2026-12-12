import {
  NEWSLETTER_CAMPAIGN_DUPLICATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID,
  NEWSLETTER_CONTENT_EDIT_CALLS,
  NEWSLETTER_CONTENT_EDIT_TOOL_ID,
  NEWSLETTER_CONTENT_START_TOOL_ID,
} from '@nessie/runtime'
import { NewsletterDuplicateSchema, NewsletterResendSchema } from '@nessie/schemas'
import {
  createNewsletterResend,
  duplicateNewsletterCampaign,
  editNewsletterContent,
  startNewsletterContent,
  updateNewsletterCampaign,
  type NewsletterScope,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitWorkerAuditEvent } from '../execute/policy.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import type { ActingMember } from './access.js'
import { assertNewsletterWriteDestination, resolveNewsletterPerson, stampNewsletterRead } from './newsletter-access.js'
import { newsletterCampaignLine, newsletterNeedsLine } from './newsletter-lines.js'
import { refuseNewsletter } from './newsletter-refusals.js'
import { result } from './ticket-context.js'

/*
 * More of a draft (`builtin-newsletter-draft-tools.ts`,
 * docs/standards/newsletter.md → "Agents"): Write the email on a draft that
 * exists, a change at a time as the designer makes it, and the row's
 * Duplicate and Resend. Each calls the `@nessie/team-admin` function its
 * route calls, as the person the run acts for, in the run's team, and leaves
 * that route's audit entry. Each makes or changes a draft; none sends.
 */

const Id = z.string().uuid()
const StartInput = z.object({
  campaignId: Id,
  baseRevision: z.number().int().nonnegative(),
  templateId: Id.optional(),
  fromCampaignId: Id.optional(),
}).strict()
const EditInput = z.object({
  campaignId: Id,
  baseRevision: z.number().int().nonnegative(),
  calls: z.array(z.object({
    name: z.enum(NEWSLETTER_CONTENT_EDIT_CALLS),
    arguments: z.record(z.unknown()),
  }).strict()).min(1).max(50),
}).strict()
const DuplicateInput = z.object({ campaignId: Id, ...NewsletterDuplicateSchema.shape }).strict()
const ResendInput = z.object({ campaignId: Id, ...NewsletterResendSchema.innerType().shape }).strict()

const created = (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
  scope: NewsletterScope,
  id: string,
  metadata: Record<string, unknown>,
): Promise<void> => emitWorkerAuditEvent(context.prisma, member.actorContext, {
  action: 'comms.newsletter.campaign_created',
  metadata: { teamId: scope.teamId, agentId: context.agentId, ...metadata },
  outcome: 'success',
  resourceId: id,
  resourceType: 'newsletter_campaign',
  tenantOverride: { organizationId: scope.organizationId, teamId: scope.teamId },
})

/** The person, the team, and a run that may write into the team's newsletter. */
const writer = async (context: BuiltinToolRuntimeContext, toolName: string) => {
  const { member, scope } = await resolveNewsletterPerson(context)
  await assertNewsletterWriteDestination(context, scope, toolName)
  stampNewsletterRead(context, scope)
  return { member, scope }
}

export const runNewsletterContentStartTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = StartInput.parse(input)
  if (Boolean(args.templateId) === Boolean(args.fromCampaignId)) {
    throw new Error('Name one starting point: templateId or fromCampaignId.')
  }
  const { scope } = await writer(context, NEWSLETTER_CONTENT_START_TOOL_ID)
  try {
    const start = args.templateId
      ? { kind: 'template' as const, templateId: args.templateId }
      : { kind: 'campaign' as const, campaignId: args.fromCampaignId as string }
    const written = await startNewsletterContent(context.prisma, scope, args.campaignId,
      { baseRevision: args.baseRevision, start })
    return result(NEWSLETTER_CONTENT_START_TOOL_ID, `campaignId=${args.campaignId} start=${start.kind}`,
      `Written from the ${start.kind === 'template' ? 'template' : 'campaign\'s email'}: `
      + `contentRevision=${written.contentRevision}. Read it with newsletter_campaign_read for its block ids.`)
  } catch (error) { return refuseNewsletter(error, { baseRevision: args.baseRevision }) }
}

/**
 * One change after another, made by the designer's own function on the email
 * as it is stored and written by the content route's write. A subject or
 * preview text a call changes is the campaign's own field, written by the
 * campaign route's update with its audit entry.
 */
export const runNewsletterContentEditTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = EditInput.parse(input)
  const { member, scope } = await writer(context, NEWSLETTER_CONTENT_EDIT_TOOL_ID)
  try {
    const edited = await editNewsletterContent(context.prisma, scope, args.campaignId, args)
    const updated = Object.keys(edited.meta).length > 0
      ? await updateNewsletterCampaign(context.prisma, scope, args.campaignId, edited.meta) : edited.campaign
    if (Object.keys(edited.meta).length > 0) {
      await emitWorkerAuditEvent(context.prisma, member.actorContext, {
        action: 'comms.newsletter.campaign_updated',
        metadata: { teamId: scope.teamId, agentId: context.agentId, fields: Object.keys(edited.meta).sort() },
        outcome: 'success', resourceId: args.campaignId, resourceType: 'newsletter_campaign',
        tenantOverride: { organizationId: scope.organizationId, teamId: scope.teamId },
      })
    }
    return result(NEWSLETTER_CONTENT_EDIT_TOOL_ID,
      `campaignId=${args.campaignId} baseRevision=${args.baseRevision} calls=${args.calls.map((call) => call.name).join(',')}`,
      [
        `Written: contentRevision=${edited.contentRevision}.`,
        ...edited.notes.map((note, index) => `${index + 1}. ${note}`),
        newsletterNeedsLine({ ...updated, hasContent: true }),
      ].filter(Boolean).join('\n'))
  } catch (error) { return refuseNewsletter(error, { baseRevision: args.baseRevision }) }
}

export const runNewsletterCampaignDuplicateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = DuplicateInput.parse(input)
  const { member, scope } = await writer(context, NEWSLETTER_CAMPAIGN_DUPLICATE_TOOL_ID)
  try {
    const copy = await duplicateNewsletterCampaign(context.prisma, scope, args.campaignId, args.name)
    await created(context, member, scope, copy.id, { copyOf: args.campaignId, start: 'duplicate' })
    return result(NEWSLETTER_CAMPAIGN_DUPLICATE_TOOL_ID, `campaignId=${args.campaignId}`,
      `Copied into the draft ${newsletterCampaignLine(copy, new Map())} contentRevision=${copy.contentRevision}.`)
  } catch (error) { return refuseNewsletter(error) }
}

export const runNewsletterCampaignResendTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { campaignId, ...fields } = ResendInput.parse(input)
  const choice = NewsletterResendSchema.parse(fields)
  const { member, scope } = await writer(context, NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID)
  try {
    const resend = await createNewsletterResend(context.prisma, scope, campaignId, choice)
    await created(context, member, scope, resend.id, {
      newPeople: choice.newPeople, resendOf: campaignId, start: 'resend', unopened: choice.unopened,
    })
    return result(NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID, `campaignId=${campaignId}`,
      `Prepared the resend ${newsletterCampaignLine(resend, new Map())} A person opens it, sees who it goes to and `
      + 'sends it.')
  } catch (error) { return refuseNewsletter(error) }
}

export const NEWSLETTER_DRAFT_TOOL_RUNNERS: Readonly<Record<
  string,
  (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => Promise<ToolExecutionResult>
>> = {
  [NEWSLETTER_CONTENT_START_TOOL_ID]: runNewsletterContentStartTool,
  [NEWSLETTER_CONTENT_EDIT_TOOL_ID]: runNewsletterContentEditTool,
  [NEWSLETTER_CAMPAIGN_DUPLICATE_TOOL_ID]: runNewsletterCampaignDuplicateTool,
  [NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID]: runNewsletterCampaignResendTool,
}
