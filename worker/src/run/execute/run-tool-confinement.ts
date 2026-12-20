import { assertReturnDestination } from '../delegation/conversation-return.js'
import { assertDelegationLineageReadable, DelegationReadDenied } from '../delegation/records.js'
import { VOICE_READ_ONLY, VOICE_READ_TOOLS } from './run-tool-restrictions.js'
import { canUseTeamSection } from '@nessie/db'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { ConfigurableTeamSection, ToolCategoryId } from '@nessie/schemas'
import { resolveRunTeamId } from '../pa-tools/access.js'
import { sentryTriageToolRefusal } from './sentry-triage-scope.js'
import { supportRefusal } from './support-triage-scope.js'
import { boardIssueTriageRefusal } from './board-issue-triage-scope.js'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RunContext } from './types.js'
import { personalSmsRunAuthorized } from '../../control/personal-sms-run-authority.js'
import { ticketWorkStandingRefusal } from './ticket-work-standing-gate.js'
import { clientsReplyRunRefusal } from './clients-reply-setup.js'
import { internalEventRunRefusal } from './internal-event-run-setup.js'
import { supervisedRunRefusal } from './supervised-run-confinement.js'
import { clientsServiceRunRefusal } from './clients-service-confinement.js'
import { isClientsServiceRun } from './clients-service-setup.js'
import { revalidateUnattendedTriggerRunAdmission } from './scheduled-trigger-admission.js'
import type { McpToolEntry } from '../mcp-toolset.js'
import { emailReplyReadRefusal } from './email-trigger-reply-confinement.js'
import { isPersonalGuestBookingPurpose, personalGuestBookingKind, personalGuestBookingToolAllowed }
  from '@nessie/team-admin/personal-guest'
import { financeTermsToolRefusal } from './finance-terms-gate.js'

const sectionOfCategory: Partial<Record<ToolCategoryId, ConfigurableTeamSection>> = {
  'email-calendar': 'comms', 'agent-mailbox': 'comms', clients: 'comms', social: 'comms',
  newsletter: 'comms', calls: 'comms', scheduling: 'comms', projects: 'projects', dashboards: 'projects',
  'coding-sessions': 'dev', executors: 'dev', agents: 'admin', workflows: 'admin', apps: 'admin',
}
const toolSections = new Map(BUILTIN_TOOL_DEFINITIONS.map(tool =>
  [tool.id, tool.id === 'team_search' ? 'search' as const : sectionOfCategory[tool.category]] as const))

/** Transport/work-purpose confinement precedes tool grants and human approvals. */
export const runToolConfinement = async (prisma: PrismaClient, input: {
  context: RunContext; actorContext: AuthorizedActionContext; executorToolNames?: ReadonlySet<string>
  toolName: string; args: Record<string, unknown>
  /** The run's connector tools, so a service run's named instance tools are told apart by entry. */
  mcpEntries?: readonly (Pick<McpToolEntry, 'exposedName' | 'instanceId' | 'originalToolName'>
    & Partial<Pick<McpToolEntry, 'scopeType' | 'scopeId' | 'personalCredentialOwnerUserId'>>)[]
}) => {
  const { context, actorContext, toolName, args, executorToolNames } = input
  if (context.voiceHandoff && context.agent.agentKind === 'shared' && (
    !VOICE_READ_TOOLS.has(toolName) || args.present === true
  )) {
    return { message: VOICE_READ_ONLY, source: 'voice_handoff', reason: 'tool_not_granted' as const }
  }
  // The worker can lose a source during inference. Refuse the next operation
  // before it opens a connector, writes a page or launches other work.
  if (context.conversationReturn) {
    const { source, target } = context.conversationReturn
    try {
      await assertReturnDestination(prisma, source, target, { sourceActor: actorContext })
      await assertDelegationLineageReadable(prisma, source, {
        basis: context.consumedSources.list(), privateSources: context.consumedSources.privateConversationSources(),
      }, { sourceActor: actorContext })
    } catch (error) {
      if (!(error instanceof DelegationReadDenied)) throw error
      return { message: 'Access changed. Stop this return without taking any action.',
        source: 'conversation_return', reason: 'tool_not_granted' as const }
    }
  }
  if (!await personalSmsRunAuthorized(prisma, { actorContext, runId: context.run.id,
    agentId: context.agent.id, threadId: context.run.threadId })) {
    return { message: 'Personal SMS authority is no longer available.',
      source: 'personal_sms_authority', reason: 'tool_not_granted' as const }
  }
  if (isPersonalGuestBookingPurpose(actorContext.actionContext.purpose)) {
    const operation = await prisma.smsOperation.findFirst({ where: {
      kind: personalGuestBookingKind(actorContext.actionContext.purpose),
      organizationId: context.channel.organizationId, input: { path: ['runId'], equals: context.run.id } } })
    const booking = (operation?.input as Record<string, unknown> | undefined)?.booking
    if (!personalGuestBookingToolAllowed(toolName, args, booking)) {
      return { message: 'This scheduling request permits only its exact owner-approved calendar creation.',
        source: 'personal_sms_booking', reason: 'tool_not_granted' as const }
    }
  }
  const sentry = await sentryTriageToolRefusal(prisma, {
    runId: context.run.id, agentId: context.agent.id, threadId: context.run.threadId,
    channelId: context.channel.id, organizationId: context.channel.organizationId,
    interactive: false, actorContext,
  }, context.sentryTriageScope, toolName, args, input.mcpEntries, context.humanAuthorityAdmission)
  if (sentry) return { message: sentry, source: 'sentry_triage_scope', reason: 'tool_not_granted' as const }
  const email = await emailReplyReadRefusal(prisma, context.emailTriggerReply, toolName, args)
  if (email) return { message: email, source: 'email_reply_scope', reason: 'tool_not_granted' as const }
  const standing = ticketWorkStandingRefusal({ args, context, executorToolNames, toolName })
  if (standing) return { message: standing, source: 'ticket_work_standing_gate',
    reason: 'ticket_work_standing' as const }
  const clients = clientsReplyRunRefusal(toolName, actorContext, context.websiteChatAnswerSpaceIds != null)
  if (clients) return { message: clients, source: 'clients_reply_gate', reason: 'clients_reply_confined' as const }
  const event = internalEventRunRefusal(toolName, actorContext)
  if (event) return { message: event, source: 'internal_event_gate', reason: 'internal_event_confined' as const }
  const support = await supportRefusal(prisma, input)
  if (support) return { message: support, source: 'support_triage', reason: 'internal_event_confined' as const }
  const section = toolSections.get(toolName)
  if (section && !await canUseTeamSection(prisma, actorContext, section,
    resolveRunTeamId({ channel: context.channel, actorContext }))) {
    return { message: 'This person does not have access to that section in this team.',
      source: 'team_section_access', reason: 'tool_not_granted' as const }
  }
  const supervised = supervisedRunRefusal(toolName, context.supervisedMember)
  if (supervised) return { message: supervised, source: 'supervised_member_gate', reason: 'tool_not_granted' as const }
  const triage = await boardIssueTriageRefusal(prisma, { context, actorContext, toolName, args })
  if (triage) return { message: triage, source: 'board_issue_triage', reason: 'internal_event_confined' as const }
  const mcpTool = input.mcpEntries?.find((entry) => entry.exposedName === toolName) ?? null
  const financeTerms = await financeTermsToolRefusal(prisma, {
    context,
    actorContext,
    toolName,
    mcpOriginalToolName: mcpTool?.originalToolName ?? null,
  })
  if (financeTerms) {
    return { message: financeTerms, source: 'finance_terms_gate', reason: 'finance_terms_required' as const }
  }
  const service = await clientsServiceRunRefusal(prisma, { context, actorContext, toolName, args,
    mcpTool,
    effectiveUserId: actorContext.actionContext.effectiveUserId ?? null })
  if (service) return { message: service, source: 'clients_service_gate', reason: 'clients_service_confined' as const }
  if (isClientsServiceRun(actorContext) && await revalidateUnattendedTriggerRunAdmission(
    prisma, context, actorContext, context.humanAuthorityAdmission,
  ) !== 'admitted') {
    return { message: 'Authority for this service request is no longer available.',
      source: 'clients_service_gate', reason: 'clients_service_confined' as const }
  }
  return null
}
