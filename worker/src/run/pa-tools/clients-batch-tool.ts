import {
  APPROVAL_ACTIONS,
  ClientsBatchProposeInputSchema,
  ClientsTemplateListInputSchema,
  OUTREACH_CARD_WORDS,
  OUTREACH_CHANNELS,
  outreachAudienceFromTool,
  outreachBatchCardWords,
  UiLanguageSchema,
  UserPreferencesSchema,
  type OutreachBatchApprovalContext,
  type OutreachBatchPreview,
  type OutreachChannel,
  type UiLanguage,
} from '@nessie/schemas'
import {
  APPROVAL_EXPIRY_UNATTENDED_MS,
  createApprovalRequestOnce,
  createOutreachBatch,
  listMessageTemplates,
  OutreachError,
  outreachTemplateVariants,
  TooManyPendingApprovalsError,
  type AgentClientChannel,
} from '@nessie/team-admin'
import type { ZodError } from 'zod'

import { openApprovalCard } from '../approval-card.js'
import { clientsBatchApprover } from '../execute/clients-batch-gate.js'
import { teamAudienceBeyondTeamReadable, teamAudienceRefusal } from '../execute/crm-write-disclosure.js'
import { toolPersonReader } from '../person-displays.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { outreachProposalPreview } from './clients-batch-audience.js'
import { agentClientChannels, channelName, chooseAgentChannel, stampClientsRead } from './clients-conversations.js'

/*
 * `clients_batch_propose` and `clients_template_list` (docs/standards/outreach.md
 * → "Agent tools"). The agent proposes; a person who manages the channel
 * approves once, on one `clients.batch.send` card, and only their Send sends.
 * What is refused is refused structurally — a channel role, a policy row, a
 * template's wording, a size — and never because of what a message says.
 */

type ToolResult = { outputPreview: string }
type OutreachAgentChannel = AgentClientChannel & { provider: OutreachChannel }

export const BATCH_NOT_PROPOSED = 'The batch could not be proposed. Tell the person and stop.'
export const BATCH_TRANSLATION_OFF = 'Translation is not turned on for this team, so the batch cannot be sent in each '
  + 'recipient’s language. Propose it without translate, or ask a person to turn on translation in Clients settings.'

const isOutreachChannel = (channel: AgentClientChannel): channel is OutreachAgentChannel =>
  (OUTREACH_CHANNELS as readonly string[]).includes(channel.provider)

const invalidInput = (error: ZodError): string => `The proposal is not complete: ${error.issues
  .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ')}`

/** The refusal an outreach function named, in words the model can act on. */
const refusal = (error: unknown): Error => {
  if (error instanceof TooManyPendingApprovalsError) return new Error(error.message)
  if (!(error instanceof OutreachError)) return error instanceof Error ? error : new Error(BATCH_NOT_PROPOSED)
  const max = typeof error.details?.max === 'number' ? error.details.max : null
  switch (error.code) {
    case 'OUTREACH_TRANSLATION_UNAVAILABLE':
      return new Error(BATCH_TRANSLATION_OFF)
    case 'OUTREACH_AUDIENCE_TOO_LARGE':
      return new Error(`That is more people than one batch may reach${max ? ` (at most ${max})` : ''}. Split it.`)
    case 'OUTREACH_BODY_TOO_LONG':
      return new Error(`The message is too long for this channel${max ? ` (at most ${max} characters)` : ''}.`)
    case 'OUTREACH_MERGE_FIELD_INVALID':
      return new Error('A field is not written as {{field_name}}: lowercase letters, digits and underscores, '
        + `like {{first_name}}. Fix ${JSON.stringify(error.details?.malformed ?? [])}.`)
    case 'OUTREACH_TEMPLATE_NOT_FOUND':
      return new Error('No template of this team has that id. Find one with clients_template_list.')
    case 'OUTREACH_VARIANT_NOT_FOUND':
      return new Error('That template has no wording for this channel. Choose another, or write the message.')
    case 'OUTREACH_NOBODY_TO_SEND_TO':
      return new Error(`Nobody in that audience can be sent this (${String(error.details?.skipped ?? '')}). `
        + 'Nothing was proposed.')
    case 'OUTREACH_SCHEDULE_IN_PAST':
      return new Error('scheduledFor has passed. Give a time in the future, or leave it out to send on approval.')
    default:
      return new Error(`${error.message}.`)
  }
}

/** The batch's channel: an SMS, email or WhatsApp one the agent was added to (see `chooseAgentChannel`). */
const chooseChannel = (context: BuiltinToolRuntimeContext, endpointId: string | undefined) =>
  chooseAgentChannel(context, endpointId, isOutreachChannel,
    'You were not added to an SMS or email channel, so you cannot propose a batch.')

const translationOn = async (context: BuiltinToolRuntimeContext, teamId: string): Promise<boolean> => {
  const policy = await context.prisma.commsTranslationPolicy.findUnique({ where: { teamId },
    select: { enabled: true, modelTier: true } })
  return Boolean(policy?.enabled && policy.modelTier)
}

const uiLanguageOf = async (context: BuiltinToolRuntimeContext, userId: string): Promise<UiLanguage> => {
  const user = await context.prisma.user.findUnique({ where: { id: userId }, select: { preferences: true } })
  return UiLanguageSchema.safeParse(UserPreferencesSchema.safeParse(user?.preferences).data?.language).data ?? 'en-GB'
}

const nameOf = async (context: BuiltinToolRuntimeContext, userId: string): Promise<string | null> => {
  try {
    return (await toolPersonReader(context)([userId])).get(userId) ?? null
  } catch {
    return null
  }
}

/** A replayed call: the approval this tool call already opened, and its batch. */
const alreadyProposed = async (context: BuiltinToolRuntimeContext): Promise<string | null> => {
  const approval = await context.prisma.approvalRequest.findFirst({
    where: { action: APPROVAL_ACTIONS.clientsBatchSend, runId: context.run.id, toolCallId: context.toolCallId },
    select: { context: true },
  })
  const batchId = (approval?.context as { batchId?: unknown } | null)?.batchId
  return typeof batchId === 'string' ? batchId : null
}

const skippedTotal = (preview: OutreachBatchPreview): number =>
  Object.values(preview.skipped).reduce((sum, count) => sum + count, 0)

/** Who was left out, by reason: `noAddress 2, optedOut 1`. */
const leftOut = (preview: OutreachBatchPreview): string => Object.entries(preview.skipped)
  .filter(([, count]) => count > 0).map(([reason, count]) => `${reason} ${count}`).join(', ')

/**
 * A batch has no disclosure basis either: the team reads it and its
 * customers receive it. What the run read must be the team's to read, as for
 * the Outbox (`teamAudienceBeyondTeamReadable`); a shared agent's private conversation is
 * refused outright, because no exact-request permit covers a batch.
 */
const assertBatchSourcesShareable = async (context: BuiltinToolRuntimeContext): Promise<void> => {
  const sources = context.consumedSources
  if (!sources) throw new Error(BATCH_NOT_PROPOSED)
  const { blocking, privateConversation } = await teamAudienceBeyondTeamReadable(context.prisma, sources, {
    organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context) })
  if (blocking.length > 0) throw new Error(teamAudienceRefusal(blocking, 'an outreach batch', 'no batch was proposed'))
  if (context.agentKind === 'shared' && (privateConversation.length > 0
    || sources.privateConversationSources().length > 0)) {
    throw new Error('This run read private messages, and a batch reaches the whole team and its customers. '
      + 'Nothing was proposed. Ask in a conversation the team can read.')
  }
}

export const runClientsBatchProposeTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolResult> => {
  const parsed = ClientsBatchProposeInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(invalidInput(parsed.error))
  const args = parsed.data
  await assertBatchSourcesShareable(context)
  const channel = await chooseChannel(context, args.endpointId)
  stampClientsRead(context, [channel])
  if (!context.toolCallId) throw new Error(BATCH_NOT_PROPOSED)
  const replayed = await alreadyProposed(context)
  if (replayed) return { outputPreview: `This batch was already proposed: ${replayed}. Nothing more was done.` }
  if (args.translate && !await translationOn(context, channel.teamId)) {
    throw new Error(BATCH_TRANSLATION_OFF)
  }
  const { organizationId } = context.channel
  // Only a live person's own turn reads the audience; any other run stores the definition for the approver.
  const requesterUserId = context.run.interactive ? resolveEffectiveUserId(context) : null
  const approverUserId = await clientsBatchApprover(context.prisma, { channel, requesterUserId })
  if (!approverUserId) {
    throw new Error(`Nobody who manages ${channelName(channel)} can approve a batch right now, so nothing was proposed.`)
  }
  const crm = 'recordIds' in args.audience ? await context.prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId, teamId: channel.teamId } }, select: { id: true } }) : null
  const audience = outreachAudienceFromTool(args.audience, crm?.id ?? null)
  if (!audience) throw new Error('This team has no CRM, so records cannot be named. Name a list or the recipients.')
  const scope = { organizationId, teamId: channel.teamId, userId: requesterUserId }
  const batch = await createOutreachBatch(context.prisma, scope, {
    audience, endpointId: channel.endpointId, name: args.name, purpose: args.purpose,
    ...(args.body !== undefined ? { body: args.body } : {}),
    ...(args.fields ? { fields: args.fields } : {}),
    ...(args.scheduledFor ? { scheduledFor: new Date(args.scheduledFor) } : {}),
    ...(args.sourceLanguage ? { sourceLanguage: args.sourceLanguage } : {}),
    ...(args.subject !== undefined ? { subject: args.subject } : {}),
    ...(args.templateId ? { templateId: args.templateId } : {}),
    ...(args.translate !== undefined ? { translate: args.translate } : {}),
  }, { proposedByAgentId: context.agentId, proposedInRunId: context.run.id, status: 'proposed' })
    .catch((error: unknown) => { throw refusal(error) })

  let preview: OutreachBatchPreview | null = null
  let approvalId: string
  let approvers: string[]
  const ui = await uiLanguageOf(context, approverUserId)
  const words = outreachBatchCardWords(batch, ui)
  try {
    if (batch.templateId && (await outreachTemplateVariants(context.prisma, batch.templateId, channel.provider))
      .size === 0) throw new OutreachError('OUTREACH_VARIANT_NOT_FOUND', 'The template has no wording for this channel')
    preview = requesterUserId
      ? await outreachProposalPreview(context.prisma, { ...scope, userId: requesterUserId }, batch) : null
    // A card asking somebody to approve sending to nobody is not a question worth their time.
    if (preview && preview.recipients === 0) {
      throw new OutreachError('OUTREACH_NOBODY_TO_SEND_TO', 'Nobody in that audience can be sent this',
        { skipped: leftOut(preview) })
    }
    const recipientsLine = `${OUTREACH_CARD_WORDS[ui].recipients}: ${preview
      ? preview.recipients.toLocaleString(ui) : OUTREACH_CARD_WORDS[ui].audienceOnSend}`
    const admits: OutreachBatchApprovalContext = { batchId: batch.id, teamId: channel.teamId }
    const created = await createApprovalRequestOnce(context.prisma, {
      action: APPROVAL_ACTIONS.clientsBatchSend,
      actorContext: context.actorContext,
      channelId: context.channel.id,
      // `admits` is what the press's effect reads; `preview` is what a renderer draws the card from.
      context: { ...admits, audience: recipientsLine, commsEndpointId: channel.endpointId, headline: words.title,
        preview },
      expiresInMs: APPROVAL_EXPIRY_UNATTENDED_MS,
      lockKey: `outreach-propose:${organizationId}:${context.agentId}`,
      matches: (pending) => pending.toolCallId === context.toolCallId,
      projectId: context.channel.projectId ?? null,
      reason: `An agent proposes sending “${batch.name}” to customers on ${channelName(channel)}.`,
      requester: { agentId: context.agentId },
      requiredApproverUserId: approverUserId,
      runId: context.run.id,
      teamId: channel.teamId,
      toolCallId: context.toolCallId,
    })
    approvalId = created.approval.id
    approvers = created.approvers.length > 0 ? created.approvers : [approverUserId]
  } catch (error) {
    // Nothing is left behind by a proposal nobody can answer.
    await context.prisma.outreachBatch.deleteMany({ where: { id: batch.id, status: 'proposed', approvalId: null } })
    throw refusal(error)
  }
  await openApprovalCard(context, {
    agentId: context.agentId,
    approverUserIds: approvers,
    content: preview ? `${words.title}\n${OUTREACH_CARD_WORDS[ui].recipients}: ${preview.recipients.toLocaleString(ui)}`
      : words.title,
    gate: { action: APPROVAL_ACTIONS.clientsBatchSend, approvalId, status: 'pending' },
    organizationId,
    originChannelId: context.channel.id,
    originSystemChannelType: context.channel.systemChannelType ?? null,
    originThreadId: context.run.threadId,
    teamId: channel.teamId,
  })

  const approver = approverUserId === requesterUserId ? 'your'
    : `${await nameOf(context, approverUserId) ?? 'the channel manager'}’s`
  const result = { batchId: batch.id, recipients: preview?.recipients ?? null, status: 'proposed' }
  const reach = preview
    ? `It would reach ${preview.recipients} ${preview.recipients === 1 ? 'person' : 'people'}`
      + (skippedTotal(preview) > 0 ? `; ${skippedTotal(preview)} are left out (${leftOut(preview)})` : '')
      + '.'
    : 'Who it reaches is worked out when the approver presses Send.'
  return { outputPreview: `${JSON.stringify(result)}\nProposed “${batch.name}” on ${channelName(channel)}. ${reach} `
    + `It waits for ${approver} Send on its card; nothing is sent before that.` }
}

const sameLanguage = (left: string, right: string): boolean =>
  left.split('-')[0]!.toLowerCase() === right.split('-')[0]!.toLowerCase()

export const runClientsTemplateListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolResult> => {
  const parsed = ClientsTemplateListInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(invalidInput(parsed.error))
  const args = parsed.data
  await agentClientChannels(context, 'read')
  const teamId = resolveRunTeamId(context)
  stampClientsRead(context, [{ teamId }])
  const templates = (await listMessageTemplates(context.prisma, { organizationId: context.channel.organizationId,
    teamId }, args.channel ? { channel: args.channel } : {}))
    .map((template) => ({ ...template, variants: template.variants
      .filter((variant) => !args.language || sameLanguage(variant.language, args.language)) }))
    .filter((template) => template.variants.length > 0 || (!args.channel && !args.language))
  if (templates.length === 0) {
    return { outputPreview: 'This team has no message templates that match. Write the message yourself.' }
  }
  return { outputPreview: JSON.stringify(templates.map((template) => ({
    defaultLanguage: template.defaultLanguage,
    fields: template.mergeFields.map((field) => field.key),
    id: template.id,
    name: template.name,
    purpose: template.purpose,
    variants: template.variants.map((variant) => ({
      body: variant.body, channel: variant.channel, language: variant.language,
      ...(variant.subject ? { subject: variant.subject } : {}),
      // A WhatsApp wording is usable only once the provider approved it.
      ...(variant.channel === 'whatsapp' ? { approvalState: variant.approvalState } : {}),
    })),
  })), null, 1) }
}
