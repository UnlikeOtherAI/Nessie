import { VOICE_READ_ONLY, VOICE_READ_TOOLS } from './run-tool-restrictions.js'
import { loadSentryTriageScope, sentryTriageMcpToolset, sentryTriageToolIds,
  sentryTriageWithheldTools, SENTRY_TRIAGE_REFUSAL } from './sentry-triage-scope.js'
import { genericWorkerOperationIds } from '../generic-worker-assignment.js'
import { BOARD_RESEARCH_BUILTIN_TOOL_IDS } from './board-research-confinement.js'
import { stampAgentTodoRead, todoFactsShowItems } from './agent-todo-disclosure.js'
import { resolveRunAgentTodoScope, resolveRunIdentityToolIds } from './delegated-run-scopes.js'
import {
  isProjectDelegatedRun, resolveProjectDelegatedToolIds, resolveWithheldRunToolIds,
} from './run-tool-admission.js'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { loadConfig } from '@nessie/config'
import { NESSIE_HELP_TOOL, NESSIE_OPEN_PAGE_TOOL, NESSIE_SUPPORT_REPORT_TOOL, TICKET_WORK_PURPOSE,
  type RunExecuteJobPayload } from '@nessie/schemas'
import { launchConversationScope } from '../executor-host-output.js'
import { runHasSocialReach } from '../social-comment-reach.js'
import { newsletterRunAccess } from '../pa-tools/newsletter-access.js'
import { resolveRunTeamId } from '../pa-tools/access.js'
import { buildRunMcpToolset } from './run-setup-mcp.js'
import { hasPersonalAgentTodoScope, isInlineCustomerSupportEnabled, loadAgentTodoPromptFacts,
  nessieSupportTeamId, readTeamInterface } from '@nessie/team-admin'
import { isPersonalAssistantPresenceRun, resolveAgentTools } from '../tool-policy.js'
import { projectOperatorRunInputOfJob, resolveRunProjectOperatorToolIds } from '../project-operator-admission.js'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import { loadOutcomeJobPromptFacts } from './outcome-job-prompt.js'
import { loadExecutorReachFacts } from './executor-reach-facts.js'
import { unusableFilesystemBuiltinIds } from '../sandboxed-tool-dispatch.js'
import { prepareRunExecutorToolset } from './run-setup-executor.js'
import { loadToolSelection } from './tool-registry.js'
import { withoutEndedWorkWrites } from './ticket-work-setup.js'
import { prepareTicketWorkRun, withoutMcpTools } from './ticket-work-standing-gate.js'
import {
  isClientsReplyRun,
  runForeignToolsets as runClientsReplyForeignToolsets,
  websiteChatOffersServices,
} from './clients-reply-setup.js'
import { confinedInternalEventRun, internalEventEntryOfRun, runForeignToolsets } from './internal-event-run-setup.js'
import { loadAgentClientsChannelModes } from './clients-agent-access.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { hasDocumentsPromptTools, resolveAgentDocumentsHome } from './agent-documents.js'
import { loadExplicitGoalIntent } from './explicit-goal-intent.js'
import { resolveRunMailboxTools } from './agent-mailbox-tools.js'
import { emailReplyWithheldTools } from './email-trigger-reply-confinement.js'
import { EMAIL_REPLY_SCOPE_REFUSAL } from './email-trigger-reply-confinement.js'
import { confinedRunToolsets } from './confined-run-toolsets.js'
import { operatorWithheldToolIds } from './operator-withheld-tools.js'
import { supervisionOfRun } from './run-supervision.js'
import { runWorksForSupervisedMember, SUPERVISED_MEMBER_WITHHELD_TOOL_IDS, supervisedMemberMcpToolset }
  from './supervised-run-confinement.js'
import {
  clientsServiceRequestIdOf, clientsServiceWithheldToolIds, isClientsServiceRun, loadClientsServiceRun,
  runClientsServiceForeignToolsets,
} from './clients-service-setup.js'

/**
 * Awaits every one of `reads`, then fails with the earliest-listed failure.
 * Joined reads therefore raise the error the sequential setup raised first,
 * and no branch is still running — effects included — once setup has thrown.
 */
export const joinInOrder = async <T extends unknown[]>(
  ...reads: { [K in keyof T]: Promise<T[K]> }
): Promise<T> => {
  const settled = await Promise.allSettled(reads)
  for (const outcome of settled) if (outcome.status === 'rejected') throw outcome.reason
  return settled.map((outcome) => (outcome as PromiseFulfilledResult<unknown>).value) as T
}

/**
 * Which tools a run holds and the toolsets that serve them: the first half of
 * run setup. Reads that decide nothing for each other run together; the one
 * effect, ticket work's machine binding, keeps its place between the reads
 * before and after it, and every toolset reads what it bound.
 */
export const admitRunToolset = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    deepWaterHandoffGuard: DeepWaterHandoffGuard
    isHandoffTurn: boolean
    /** Whether a steer the run takes is waiting (`steeringProbeOf`); absent for a run that takes none. */
    steeringWaiting?: (() => Promise<boolean>) | undefined
  },
) => {
  const [explicitGoalIntent, { allowedBuiltinIds: admittedToolIds, selectedOperationIds }, agentRecord,
    designInvocation, ticketSpecialist] = await joinInOrder(
    loadExplicitGoalIntent(deps.prisma, { payload, runId: context.run.id, threadId: context.run.threadId }),
    loadToolSelection(deps.prisma, context),
    deps.prisma.agent.findUnique({
      where: { id: context.agent.id },
      select: {
        toolPolicy: true,
        parentAgentId: true,
        projectId: true,
        todosEnabled: true,
        systemManaged: true,
        parentAgent: { select: { id: true, name: true, projectId: true, systemManaged: true } },
      },
    }),
    context.run.delegationInvocationId
      ? deps.prisma.agentDelegation.findUnique({
          where: { id: context.run.delegationInvocationId }, select: { kind: true },
        }) : Promise.resolve(null),
    context.run.delegationInvocationId ? deps.prisma.devTicketCoordination.findFirst({ where: {
      delegationId: context.run.delegationInvocationId, organizationId: context.channel.organizationId,
      kind: 'specialist',
    }, select: { verdict: true } }) : Promise.resolve(null),
  )
  const specialistReadIds = new Set(ticketSpecialist?.verdict === 'design' ? [] : [
    'skill_read', 'skills_list', 'kb_search', 'kb_page_read',
    ...(ticketSpecialist?.verdict === 'researcher' ? ['web_search', 'web_fetch'] : []),
  ])
  context.sentryTriageScope = (context.run.triggerId || context.run.triggerDeliveryId
    || context.run.continuationOfRunId || payload.actorContext.actionContext.purpose === 'sentry:issue')
    ? await loadSentryTriageScope(deps.prisma, {
    runId: context.run.id, agentId: context.agent.id, threadId: context.run.threadId,
    channelId: context.channel.id, organizationId: context.channel.organizationId,
    interactive: payload.interactive === true, actorContext: payload.actorContext,
  }, deps.humanAuthorityAdmission) ?? undefined : undefined
  const allowedToolIds = genericWorkerOperationIds(context.workerAssignment ?? null, admittedToolIds)
  const mailboxTools = await resolveRunMailboxTools(deps.prisma, { context, payload,
    policy: agentRecord?.toolPolicy as Record<string, boolean> | null ?? null, enabledToolIds: allowedToolIds })
  const toolPolicy = mailboxTools.toolPolicy
  const ticketWorkRun = payload.actorContext.actionContext.purpose === TICKET_WORK_PURPOSE
  // A customer's wake holds only the Clients tools and knowledge reads, and no
  // agent is offered the Clients tools without a channel (`clients-reply-setup.ts`).
  const clientsReply = isClientsReplyRun(payload.actorContext)
  // A website visitor's wake holds six of them, and reads only its channel's folders.
  const websiteChat = clientsReply && context.websiteChatAnswerSpaceIds != null
  // And the two service tools only when its channel offers a service that keys on nobody.
  const websiteChatServices = websiteChat
    && await websiteChatOffersServices(deps.prisma, context.commsConversationId ?? null)
  // An internal event's wake holds what its entry allows, and only an untrusted
  // one is confined (`internal-event-run-setup.ts`).
  const internalEvent = internalEventEntryOfRun(payload.actorContext)
  // A customer service's run holds its service's one capability and nothing
  // else (`clients-service-setup.ts`); a request it cannot read holds nothing.
  const clientsServiceRequestId = clientsServiceRequestIdOf(payload.actorContext)
  const clientsService = !isClientsServiceRun(payload.actorContext) ? undefined : clientsServiceRequestId
    ? (await loadClientsServiceRun(deps.prisma, { requestId: clientsServiceRequestId, runId: context.run.id }))?.service
      ?? null
    : null
  // It recalls nothing, as an untrusted event's wake does not.
  const confined = confinedInternalEventRun(payload.actorContext) || clientsService !== undefined
  const [ticketWork, clientsChannelModes, socialReach, projectOperatorToolIds, filesystemToolsWithoutRoots,
    supervisedMember] =
    await joinInOrder(
      // Bound before any tool is resolved: a standing run is offered less.
      prepareTicketWorkRun(deps.prisma, { context, payload }),
      loadAgentClientsChannelModes(deps.prisma, {
        agentId: context.agent.id, organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId({ channel: context.channel, actorContext: payload.actorContext }),
      }),
      // No run is offered the public-comment tools without a channel in its
      // reach: a comment's wake its own, a person's the channels they manage.
      runHasSocialReach(deps.prisma, {
        actorContext: payload.actorContext, agentId: context.agent.id, organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId({ channel: context.channel, actorContext: payload.actorContext }),
      }),
      // The third arm: an ordinary agent holding `project_operator`, on a live
      // requester's turn in a channel it is bound to. Never on a trigger, a
      // schedule, ticket work or any other kickoff that carries a purpose.
      resolveRunProjectOperatorToolIds(deps.prisma, {
        ...projectOperatorRunInputOfJob(payload, {
          agentId: context.agent.id,
          channelId: context.channel.id,
          organizationId: context.channel.organizationId,
          runId: context.run.id,
          threadId: context.run.threadId,
        }),
        toolPolicy,
      }),
      unusableFilesystemBuiltinIds(deps.prisma, context.channel.organizationId),
      // Working for a supervised member: no tool that reaches outside the team.
      runWorksForSupervisedMember(deps.prisma, {
        actorContext: payload.actorContext, organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId({ channel: context.channel, actorContext: payload.actorContext }),
      }),
    )
  // Kept on the run for the per-call refusal (`runToolConfinement`).
  context.supervisedMember = supervisedMember
  // Only a supervised member's run is judged (docs/standards/safeguarding-review.md).
  context.supervision = supervisionOfRun(supervisedMember, deps.prisma, payload, context)
  const ticketWorkStanding = context.ticketWorkScope?.standing === true
  // Ordinary shared agents may receive project tools only when a real person
  // initiated this project-channel run (or a bounded durable peer request did),
  // the agent remains bound there, and its policy explicitly grants each tool.
  const projectDelegation = isProjectDelegatedRun({
    agentKind: context.agent.agentKind,
    channelProjectId: context.channel.projectId,
    actorType: payload.actorContext.actor.actorType,
    interactive: payload.interactive === true,
    purpose: payload.actorContext.actionContext.purpose,
    ticketWorkProjectId: ticketWork?.projectId ?? null,
    privateTicketWorkAuthority: context.ticketWorkScope?.privateAuthority === true,
  })
    && (await deps.prisma.agentBinding.count({
      where: { agentId: context.agent.id, channelId: context.channel.id },
    })) > 0
  const projectDelegatedToolIds = withoutEndedWorkWrites(
    context.sentryTriageScope ? sentryTriageToolIds(context.sentryTriageScope, toolPolicy)
      : resolveProjectDelegatedToolIds(projectDelegation, toolPolicy, ticketWorkRun),
    ticketWork,
  )

  // D3: the one place the identity-tool admission is decided. Both the schema
  // array below and the per-call gate downstream consume this same set, so a
  // stale schema cannot be exercised and a tool is never offered-then-denied.
  const identityToolIds = resolveRunIdentityToolIds(context, payload)
  const todoScope = resolveRunAgentTodoScope(context, payload.actorContext)
  const liveRequester = payload.interactive === true && payload.actorContext.actor.actorType === 'user'
  const emailReplyWithheld = !context.emailTriggerReply
  // Help with Nessie itself is for a team member talking to the agent: never a
  // customer's conversation or an unattended run.
  const memberIsHere = liveRequester && !clientsReply && !websiteChat && clientsService === undefined
  // A report only while the install answers them and UOA's `inline_customer_support` is not off.
  const nessieSupportOffered = memberIsHere && nessieSupportTeamId() !== null && await isInlineCustomerSupportEnabled()
  // The guide and the page map describe the work app; a family team's app is another one.
  const nessieHelpOffered = memberIsHere && await readTeamInterface(deps.prisma,
    resolveRunTeamId({ channel: context.channel, actorContext: payload.actorContext })) !== 'family'

  const { allowedIds: resolvedAllowedIds } = resolveAgentTools(
    allowedToolIds,
    BUILTIN_TOOL_DEFINITIONS,
    toolPolicy,
    context.agent.parentAgentId,
    context.agent.agentKind,
    {
      // Structural loop bound for `agent_handoff` (D8): a global agent's row
      // carries a slug, and the tool is omitted from its schema array rather
      // than offered and denied.
      agentSystemSlug: context.agent.systemSlug ?? null,
      systemManaged: context.agent.systemManaged === true,
      identityToolIds,
      projectDelegatedToolIds,
      projectOperatorToolIds,
      liveRequester,
      isPersonalAssistantPresence: isPersonalAssistantPresenceRun({
        agentKind: context.agent.agentKind,
        principalUserId: context.run.principalUserId,
        systemChannelType: context.channel.systemChannelType,
      }),
      withheldToolIds: new Set([...(ticketSpecialist
        ? BUILTIN_TOOL_DEFINITIONS.filter(tool => !specialistReadIds.has(tool.id)).map(tool => tool.id) : []),
        ...(emailReplyWithheld ? ['email_trigger_reply'] : []),
        ...(nessieSupportOffered ? [] : [NESSIE_SUPPORT_REPORT_TOOL]),
        ...(nessieHelpOffered ? [] : [NESSIE_HELP_TOOL, NESSIE_OPEN_PAGE_TOOL]),
        ...emailReplyWithheldTools(context.emailTriggerReply),
        ...mailboxTools.withheldToolIds,
        ...(context.sentryTriageScope ? sentryTriageWithheldTools() : []),
        ...(clientsService !== undefined ? clientsServiceWithheldToolIds(clientsService) : []),
        ...operatorWithheldToolIds({ slackPostingEnabled: loadConfig().integrations.slackPostingEnabled }),
        ...resolveWithheldRunToolIds({
        isHandoffTurn: input.isHandoffTurn,
        outcomeDesign: designInvocation?.kind === 'design',
        outcomeJobId: context.run.outcomeJobId,
        todosEnabled: (agentRecord?.todosEnabled ?? false) && todoScope !== null,
        ticketWork: ticketWorkRun,
        ticketWorkStanding,
        privateTicketWork: context.ticketWorkScope?.privateAuthority === true,
        clientsChannels: clientsChannelModes.length > 0,
        clientsChannelModes,
        liveRequester,
        clientsReply,
        websiteChat,
        websiteChatServices,
        internalEvent,
        clientsService: clientsService !== undefined,
        socialReach,
        newsletterAccess: newsletterRunAccess(payload.actorContext),
        filesystemToolsWithoutRoots,
        tablesEnabled: deps.teamData?.settings.enabled === true,
      }),
        ...(supervisedMember ? SUPERVISED_MEMBER_WITHHELD_TOOL_IDS : [])]),
    },
  )
  if (context.boardResearchWorkId) {
    for (const id of resolvedAllowedIds) if (!BOARD_RESEARCH_BUILTIN_TOOL_IDS.has(id)) resolvedAllowedIds.delete(id)
  } else resolvedAllowedIds.delete('ticket_research_ready')

  const voiceReadOnly = context.voiceHandoff && context.agent.agentKind === 'shared'
  if (voiceReadOnly) {
    for (const id of resolvedAllowedIds) if (!VOICE_READ_TOOLS.has(id)) resolvedAllowedIds.delete(id)
  }
  const resolvedToolIds = genericWorkerOperationIds(context.workerAssignment ?? null, resolvedAllowedIds)
  // A spawned child shares its parent's documents home. The PA is
  // system-managed and writes personal artifacts to its user's My Docs, so it
  // has no agent home at all.
  const documentsAgent = agentRecord?.parentAgent ?? {
    id: context.agent.id,
    name: context.agent.name,
    projectId: agentRecord?.projectId ?? null,
    systemManaged: agentRecord?.systemManaged ?? false,
  }
  // A website visitor's wake reads its channel's folders, named in its kickoff; its own home is not one.
  const documentsHome = hasDocumentsPromptTools(resolvedToolIds)
    && !documentsAgent.systemManaged && !websiteChat
    ? await resolveAgentDocumentsHome(deps.prisma, {
      agentId: documentsAgent.id,
      agentName: documentsAgent.name,
      organizationId: context.channel.organizationId,
      projectId: documentsAgent.projectId,
    })
    : null

  // A person launched local apps in this run's own conversation: the launch
  // itself, or a lease carried from it, which only ever carries within the
  // conversation the launch opened. What the machine answers — a program's
  // output, a coding session's title in the reach facts — is shown there.
  const hostOutput = { launchScope: launchConversationScope(context.channel.id), sink: context.consumedSources }
  // A customer's wake keeps its own confinement until it is fired as a
  // catalogue event; any other run is confined by its internal event, if any.
  const packageEditor = context.agent.systemSlug === 'wireframe-designer'
  const foreignToolsets: typeof runForeignToolsets = ticketSpecialist
    ? async () => confinedRunToolsets('Use the assignment brief and its authorized evidence.')
    : voiceReadOnly ? async () => confinedRunToolsets(VOICE_READ_ONLY)
    : packageEditor
    ? async () => confinedRunToolsets('This editor works only with the selected wireframe or HTML file.')
    : context.emailTriggerReply
    ? async () => confinedRunToolsets(EMAIL_REPLY_SCOPE_REFUSAL)
    : clientsReply ? (_actorContext, build) => runClientsReplyForeignToolsets(true, build)
    : clientsService !== undefined ? (_actorContext, build) => runClientsServiceForeignToolsets(clientsService, build)
    : runForeignToolsets
  const [{ mcpToolset, executorToolset }, todoFacts, outcomeJobs] = await joinInOrder(
    foreignToolsets(payload.actorContext, {
      mcp: async () => {
        const tools = ticketWorkStanding ? withoutMcpTools()
          : supervisedMember ? supervisedMemberMcpToolset() : await buildRunMcpToolset(deps, context, payload, {
        deepWaterHandoffGuard: input.deepWaterHandoffGuard,
        toolPolicy,
        })
        return context.sentryTriageScope ? sentryTriageMcpToolset(context.sentryTriageScope, tools) : tools
      },
      executor: async () => context.sentryTriageScope
        ? confinedRunToolsets(SENTRY_TRIAGE_REFUSAL).executorToolset : prepareRunExecutorToolset(deps, {
        context, hostOutput, payload, steeringWaiting: input.steeringWaiting, ticketWork, toolPolicy,
      }),
    }),
    todoScope && (resolvedToolIds.has('todo_start') || resolvedToolIds.has('todo_template_propose'))
      ? loadAgentTodoPromptFacts(deps.prisma, {
          ...todoScope,
          agentId: context.agent.id,
          organizationId: context.channel.organizationId,
          includeSharedWithPrivate: Boolean(todoScope.principalUserId
            && !hasPersonalAgentTodoScope(context.agent)),
        })
      : Promise.resolve(null),
    loadOutcomeJobPromptFacts(deps.prisma, context.run.outcomeJobId, resolvedToolIds),
  )
  if (todoFacts && todoScope && todoFactsShowItems(todoFacts)) stampAgentTodoRead(context.consumedSources, todoScope)
  // Read from the toolset the model actually holds, so "bound" is never said
  // of an operation the toolset dropped. A DeepWater handoff turn keeps its
  // server-authored prompt byte-identical, as it does for the checkpoint.
  const executorReach = input.isHandoffTurn || context.emailTriggerReply || context.sentryTriageScope
    || packageEditor || voiceReadOnly
    ? null : await loadExecutorReachFacts(deps.prisma, {
    agentId: context.agent.id,
    channelId: context.channel.id,
    hostOutput,
    lease: context.executorLease,
    organizationId: context.channel.organizationId,
    personUserId: payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : null,
    runId: context.run.id,
    standing: context.ticketWorkMachine,
    toolNames: executorToolset.handledNames,
    repositorySetup: Boolean(executorToolset.repositorySetup),
    machines: executorToolset.machines,
  })
  return {
    allowedToolIds, clientsReply, confined, documentsHome, executorReach, executorToolset, explicitGoalIntent,
    identityToolIds, liveRequester, mcpToolset, outcomeJobs, projectDelegatedToolIds, projectOperatorToolIds,
    resolvedToolIds, selectedOperationIds, ticketWork, ticketWorkRun, todoFacts, todoScope, toolPolicy,
  }
}
