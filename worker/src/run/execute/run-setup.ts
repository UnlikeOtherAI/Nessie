import { prepareContinuationBrowserSessions } from '../browser-cloud/continuation-sessions.js'
import { genericWorkerOperationIds } from '../generic-worker-assignment.js'
import { privateTodoRecallScopeForTools, stampAgentTodoRead } from './agent-todo-disclosure.js'
import { resolveRunAgentTodoScope, resolveRunIdentityToolIds } from './delegated-run-scopes.js'
import type { RunExecutionSetup } from './run-setup-contract.js'
import {
  holdsProjectWriteTools, isProjectDelegatedRun, resolveProjectDelegatedToolIds, resolveWithheldRunToolIds,
} from './run-tool-admission.js'
export { runArmToolIds, type RunExecutionSetup } from './run-setup-contract.js'
import { markRecallsInjected } from '@nessie/memory'
import {
  AGENT_CONVERSATIONS_LIST_TOOL_ID,
  AGENT_CONVERSATION_START_TOOL_ID,
  AGENT_HANDOFF_TOOL_ID,
  CONVERSATION_REFERENCE_TOOL_ID,
  BUILTIN_TOOL_DEFINITIONS,
} from '@nessie/runtime'
import { APPROVAL_ACTIONS, TICKET_WORK_PURPOSE, type RunExecuteJobPayload } from '@nessie/schemas'
import { fileServiceFor } from '../file-service.js'
import { launchConversationScope } from '../executor-host-output.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import { runHasSocialReach } from '../social-comment-reach.js'
import { buildRunMcpToolset } from './run-setup-mcp.js'
import { deepCrmRoutingFacts } from './deepcrm-routing.js'
import { hasPersonalAgentTodoScope, loadAgentTodoPromptFacts } from '@nessie/team-admin'
import { isPersonalAssistantPresenceRun, resolveAgentTools } from '../tool-policy.js'
import { projectOperatorRunInputOfJob, resolveRunProjectOperatorToolIds } from '../project-operator-admission.js'
import { REQUESTER_OWNED_OPERATOR_WRITES } from './private-conversation-write-gate.js'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import {
  admitRunCheckpoint,
  buildCheckpointInjection,
  loadRunCheckpointForRun,
} from './checkpoint.js'
import {
  buildMemoryContext,
  readsRoomHistoryAsRoom,
  retrieveRunRecall,
  runDelegationFacts,
} from './memory.js'
import { addedReplyRestriction } from './agent-message.js'
import { buildModelPrompt, loadConversation } from './prompt.js'
import { loadOutcomeJobPromptFacts } from './outcome-job-prompt.js'
import { loadExecutorReachFacts } from './executor-reach-facts.js'
import { unusableFilesystemBuiltinIds } from '../sandboxed-tool-dispatch.js'
import { buildOneOnOnePlanBlock } from './one-on-one-plan.js'
import { prepareRunExecutorToolset } from './run-setup-executor.js'
import { viewerSatisfiesBasis } from '@nessie/runtime'
import { openRunRequestedReads, resolveDisclosureViewer } from './disclosure-viewer.js'
import { loadEmailConversationContext } from './email-conversation-context.js'
import { loadToolSelection } from './tool-registry.js'
import {
  ticketWorkRecallSkipped,
  withoutEndedWorkWrites,
} from './ticket-work-setup.js'
import {
  prepareTicketWorkRun,
  withoutMcpTools,
} from './ticket-work-standing-gate.js'
import {
  agentHoldsClientsChannel,
  isClientsReplyRun,
  runForeignToolsets as runClientsReplyForeignToolsets,
} from './clients-reply-setup.js'
import { confinedInternalEventRun, internalEventEntryOfRun, runForeignToolsets } from './internal-event-run-setup.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import {
  browserLoginRequestPromptTools,
  hasCardPromptTools,
} from './agent-cards-prompt.js'
import {
  hasDocumentsPromptTools,
  resolveAgentDocumentsHome,
} from './agent-documents.js'
import { resolveRunTeamId } from '../pa-tools/access.js'
import { loadExplicitGoalIntent } from './explicit-goal-intent.js'

// Everything the agentic loop needs, assembled once: the agent's toolset, its
// conversation window, recalled memories, any checkpoint left by an earlier
// incomplete run, and the resulting model prompt.

export const prepareRunExecution = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    deepWaterHandoffGuard: DeepWaterHandoffGuard
    // Non-null for a DeepWater launch turn: its prompt is server-authored, so
    // no routing block and no checkpoint injection.
    isHandoffTurn: boolean
    prompt: string
  },
): Promise<RunExecutionSetup> => {
  await prepareContinuationBrowserSessions(deps.cloudBrowser, context.run.continuationOfRunId)
  const explicitGoalIntent = await loadExplicitGoalIntent(deps.prisma, {
    payload, runId: context.run.id, threadId: context.run.threadId,
  })
  const { allowedBuiltinIds: admittedToolIds, selectedOperationIds } =
    await loadToolSelection(deps.prisma, context)
  const allowedToolIds = genericWorkerOperationIds(context.workerAssignment ?? null, admittedToolIds)

  const agentRecord = await deps.prisma.agent.findUnique({
    where: { id: context.agent.id },
    select: {
      toolPolicy: true,
      parentAgentId: true,
      projectId: true,
      todosEnabled: true,
      systemManaged: true,
      parentAgent: { select: { id: true, name: true, projectId: true, systemManaged: true } },
    },
  })
  const toolPolicy = agentRecord?.toolPolicy as Record<string, boolean> | null ?? null
  const designInvocation = context.run.delegationInvocationId
    ? await deps.prisma.agentDelegation.findUnique({
        where: { id: context.run.delegationInvocationId }, select: { kind: true },
      }) : null
  const ticketWorkRun = payload.actorContext.actionContext.purpose === TICKET_WORK_PURPOSE
  // Bound before any tool is resolved: a standing run is offered less.
  const ticketWork = await prepareTicketWorkRun(deps.prisma, { context, payload })
  const ticketWorkStanding = context.ticketWorkScope?.standing === true
  // A customer's wake holds only the Clients tools and knowledge reads, and no
  // agent is offered the Clients tools without a channel (`clients-reply-setup.ts`).
  const clientsReply = isClientsReplyRun(payload.actorContext)
  const clientsChannels = await agentHoldsClientsChannel(deps.prisma, {
    agentId: context.agent.id, organizationId: context.channel.organizationId,
  })
  // An internal event's wake holds what its entry allows, and only an untrusted
  // one is confined (`internal-event-run-setup.ts`).
  const internalEvent = internalEventEntryOfRun(payload.actorContext)
  const confined = confinedInternalEventRun(payload.actorContext)

  // No run is offered the public-comment tools without a channel in its
  // reach: a comment's wake its own, a person's the channels they manage.
  const socialReach = await runHasSocialReach(deps.prisma, {
    actorContext: payload.actorContext, agentId: context.agent.id, organizationId: context.channel.organizationId,
  })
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
    resolveProjectDelegatedToolIds(projectDelegation, toolPolicy, ticketWorkRun),
    ticketWork,
  )

  // D3: the one place the identity-tool admission is decided. Both the schema
  // array below and the per-call gate downstream consume this same set, so a
  // stale schema cannot be exercised and a tool is never offered-then-denied.
  const identityToolIds = resolveRunIdentityToolIds(context, payload)
  // The third arm: an ordinary agent holding `project_operator`, on a live
  // requester's turn in a channel it is bound to. Never on a trigger, a
  // schedule, ticket work or any other kickoff that carries a purpose.
  const projectOperatorToolIds = await resolveRunProjectOperatorToolIds(deps.prisma, {
    ...projectOperatorRunInputOfJob(payload, {
      agentId: context.agent.id,
      channelId: context.channel.id,
      organizationId: context.channel.organizationId,
      runId: context.run.id,
      threadId: context.run.threadId,
    }),
    toolPolicy,
  })
  const todoScope = resolveRunAgentTodoScope(context, payload.actorContext)
  const liveRequester = payload.interactive === true && payload.actorContext.actor.actorType === 'user'

  const filesystemToolsWithoutRoots = await unusableFilesystemBuiltinIds(deps.prisma, context.channel.organizationId)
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
      identityToolIds,
      projectDelegatedToolIds,
      projectOperatorToolIds,
      liveRequester,
      isPersonalAssistantPresence: isPersonalAssistantPresenceRun({
        agentKind: context.agent.agentKind,
        principalUserId: context.run.principalUserId,
        systemChannelType: context.channel.systemChannelType,
      }),
      withheldToolIds: resolveWithheldRunToolIds({
        isHandoffTurn: input.isHandoffTurn,
        outcomeDesign: designInvocation?.kind === 'design',
        todosEnabled: (agentRecord?.todosEnabled ?? false) && todoScope !== null,
        ticketWork: ticketWorkRun,
        ticketWorkStanding,
        privateTicketWork: context.ticketWorkScope?.privateAuthority === true,
        clientsChannels,
        clientsReply,
        internalEvent,
        socialReach,
        filesystemToolsWithoutRoots,
      }),
    },
  )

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
  const documentsHome = hasDocumentsPromptTools(resolvedToolIds)
    && !documentsAgent.systemManaged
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
  const foreignToolsets: typeof runForeignToolsets = clientsReply
    ? (_actorContext, build) => runClientsReplyForeignToolsets(true, build)
    : runForeignToolsets
  const [{ mcpToolset, executorToolset }, todoFacts] = await Promise.all([
    foreignToolsets(payload.actorContext, {
      mcp: async () => ticketWorkStanding ? withoutMcpTools() : buildRunMcpToolset(deps, context, payload, {
        deepWaterHandoffGuard: input.deepWaterHandoffGuard,
        toolPolicy,
      }),
      executor: async () => prepareRunExecutorToolset(deps, { context, hostOutput, payload, ticketWork, toolPolicy }),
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
  ])
  if (todoFacts && todoScope) stampAgentTodoRead(context.consumedSources, todoScope)
  // Read from the toolset the model actually holds, so "bound" is never said
  // of an operation the toolset dropped. A DeepWater handoff turn keeps its
  // server-authored prompt byte-identical, as it does for the checkpoint.
  const executorReach = input.isHandoffTurn ? null : await loadExecutorReachFacts(deps.prisma, {
    agentId: context.agent.id,
    channelId: context.channel.id,
    hostOutput,
    lease: context.executorLease,
    organizationId: context.channel.organizationId,
    personUserId: payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : null,
    runId: context.run.id,
    standing: context.ticketWorkMachine,
    toolNames: executorToolset.handledNames,
    machines: executorToolset.machines,
  })

  const effectiveUserId =
    payload.actorContext.actionContext.effectiveUserId
    ?? (payload.actorContext.actor.actorType === 'user'
      ? payload.actorContext.actor.actorId
      : undefined)
  const liveEntitlements = effectiveUserId
    ? await resolveRunLiveEntitlements(deps.prisma, {
      organizationId: context.channel.organizationId,
      uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
      userId: effectiveUserId,
    })
    : undefined
  const viewer = await resolveDisclosureViewer(
    deps.prisma,
    payload,
    context.channel.organizationId,
    resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
    liveEntitlements,
  )
  const conversation = await loadConversation(deps.prisma, {
    consumedSources: context.consumedSources,
    files: fileServiceFor(deps.prisma),
    organizationId: context.channel.organizationId,
    rootMessageId: context.conversationRootMessageId,
    threadId: context.run.threadId,
    ...(ticketWorkRun ? { ticketWorkAgentId: context.agent.id } : {}),
    ...(readsRoomHistoryAsRoom(runDelegationFacts(context), liveRequester)
      ? { addedRestriction: (scopes) => addedReplyRestriction(context, scopes) }
      : {}),
    viewer,
  })
  // Every kickoff is built from the ticket: the run has read its project, so
  // what it writes outside that project's audience carries the project's basis.
  if (ticketWork) context.consumedSources.add({ scopeId: ticketWork.projectId, scopeType: 'project' })
  // Mail is not a Message row, so a run woken by email would otherwise see only
  // the one-line reference. This is also where its disclosure scope is fed.
  const emailContext =
    context.emailConversationId && context.emailMailboxId
      ? await loadEmailConversationContext(deps.prisma, {
        agentId: context.agent.id,
        consumedSources: context.consumedSources,
        conversationId: context.emailConversationId,
        mailboxId: context.emailMailboxId,
      })
      : null

  // A run lent a project write recalls only what every project reader already
  // has, so recalled material cannot shut its own ticket writes — and so does a
  // run holding the operator's, which write boards, columns and spaces. A new
  // project is not one of those: only its asker is in it, and the author rule
  // judges it (`REQUESTER_OWNED_OPERATOR_WRITES`), so Create projects alone
  // narrows nothing a person's own conversation with the agent recalls.
  const projectWriteRecall = holdsProjectWriteTools(
    new Set([
      ...projectDelegatedToolIds,
      ...[...projectOperatorToolIds].filter((toolId) => !REQUESTER_OWNED_OPERATOR_WRITES.has(toolId)),
    ]),
    resolvedToolIds,
  )
  // A `ticket.work` run recalls nothing: its context is its kickoff and the
  // filtered window above, and recall from its own thread would bring back
  // exactly the messages that filter keeps out (`ticketWorkRecallSkipped`).
  // Each delegated assignment has its own brief and thread. Automatically
  // recalling another assignment or the specialist's private DM defeats that isolation.
  // A customer's wake, and any untrusted event's wake, recalls nothing either:
  // what it answers from is what it reads through the tools it is allowed.
  const recall = !ticketWorkRecallSkipped(payload.actorContext) && !context.run.delegationInvocationId
    && !clientsReply && !confined
  const privateTodoScope = privateTodoRecallScopeForTools(todoScope, context.channel.id, resolvedToolIds)
  const { learnedContext, memories } = recall
    ? await retrieveRunRecall(deps, context, payload, input.prompt, liveEntitlements, {
        holdsProjectWriteTools: projectWriteRecall,
        privateTodoScope,
      })
    : { learnedContext: null, memories: [] }
  // Raw conversation history is searched on request, not automatically
  // (docs/standards/disclosure-boundaries.md → "Three settled choices"), so
  // automatic recall is this one indexed memory query and its one embedding.
  // Earlier conversations stay one deliberate read away — `message_search`,
  // `message_history`, `history_lookup` — which stamp the run like any read.
  // With the memory service set up for this agent, the person's card and what
  // was discovered join the same context (`retrieveRunRecall`).
  const memoryContext = [buildMemoryContext(memories), learnedContext]
    .filter((part): part is string => Boolean(part)).join('\n\n') || null
  const injectedRecallIds = memories.flatMap((memory) =>
    memory.recallId ? [memory.recallId] : [],
  )

  if (injectedRecallIds.length > 0) {
    await markRecallsInjected(injectedRecallIds, deps.searchConfig.pool)
  }

  // Admission or the canonical resumer already claimed this exact checkpoint
  // before setup could spend. Never repeat the conversation candidate claim:
  // a refused source/Goal handover must stay unclaimed. DeepWater launch
  // prompts remain byte-identical and exclude generic checkpoint injection.
  const loadedCheckpoint = input.isHandoffTurn
    ? null
    : await loadRunCheckpointForRun(deps.prisma, {
      agentId: context.agent.id,
      principalUserId: context.run.principalUserId ?? null,
      resumer: null,
      rootMessageId: context.replyRootMessageId ?? null,
      runId: context.run.id,
      threadId: context.run.threadId,
    })

  // A checkpoint gets exactly the treatment the transcript gets, and for the
  // same reason: it is a carry-forward channel for another run's words. The
  // transcript withholds turns this viewer cannot read (`partitionByDisclosure`)
  // and inherits the basis of the ones it admits, so that "summarise that"
  // cannot launder a restricted turn. Without the same two halves here, "keep
  // going" did exactly that — the note carries verbatim tool output, and the
  // resumed reply computed its basis from a sink that had never seen those
  // scopes.
  //
  // Withheld: the person resuming cannot reach the sources, so the run must not
  // answer them from it. Admitted: inherit, so the continuation's own reply is
  // restricted the way the interrupted one was.
  const checkpoint = loadedCheckpoint
    && !viewerSatisfiesBasis(loadedCheckpoint.basisScopes, viewer)
    ? null
    : loadedCheckpoint
  // Its note may also quote local program output, which its basis cannot say
  // (`loadCheckpointHostOutputScopes`); admitting it re-stamps that too.
  if (checkpoint) {
    await admitRunCheckpoint(deps.prisma, context.consumedSources, checkpoint)
  }

  // Tool names are structural registry ids, not model-provided prose. The
  // continuation still replans through the model, but this durable fact makes
  // it deliberately re-issue the one call the human approved.
  const approvalInstruction = payload.actorContext.approval?.approvalId
    ? await deps.prisma.approvalRequest.findFirst({
      where: {
        action: APPROVAL_ACTIONS.toolInvoke,
        id: payload.actorContext.approval.approvalId,
        organizationId: context.channel.organizationId,
        status: 'approved',
      },
      select: { toolName: true },
    }).then((approval) => approval?.toolName
      ? `A human approved your proposed ${approval.toolName} call. Re-issue it to proceed.`
      : null)
    : null

  // Everything the platform assembles is in the sink now. On a live person's
  // own turn — reading as that person, not as someone they act for — what
  // enters from here on is what their request fetched, and a reply built only
  // on it is them sharing it with the room (rule 4, `roomShareOf`).
  openRunRequestedReads(context, payload, viewer, liveRequester)

  return {
    allowedToolIds,
    explicitGoalIntent,
    checkpoint,
    identityToolIds,
    projectDelegatedToolIds,
    projectOperatorToolIds,
    liveRequester,
    executorToolset,
    initialMessages: buildModelPrompt(conversation, context, input.prompt, memoryContext, {
      explicitGoalIntent,
      approvalInstruction,
      emailConversation: emailContext?.block ?? null,
      checkpointNotes: checkpoint ? buildCheckpointInjection(checkpoint) : null,
      executorReach,
      replyPlan: buildOneOnOnePlanBlock(
        context.oneOnOnePlan,
        conversation.find((turn) => turn.id === context.oneOnOnePlan?.earlier?.messageId)?.content
          ?? null,
      ),
      deepCrm: input.isHandoffTurn ? null : deepCrmRoutingFacts(mcpToolset),
      routing: {
        hasDelegate: resolvedToolIds.has('delegate'),
        researchTools: mcpToolset.managedResearchToolNames,
        hasCardPost: resolvedToolIds.has('card_post'),
        hasWebSearch: resolvedToolIds.has('web_search'),
        isHandoffTurn: input.isHandoffTurn,
      },
      mailbox: {
        hasGoogleMailTools: resolvedToolIds.has('gmail_search')
          || resolvedToolIds.has('gmail_draft_create'),
        hasConnectedMailboxTools: resolvedToolIds.has('mailbox_search')
          || resolvedToolIds.has('mailbox_send'),
        hasCalendarTools: resolvedToolIds.has('calendar_events_list')
          || resolvedToolIds.has('calendar_event_create'),
        hasDelegate: resolvedToolIds.has('delegate'),
      },
      handoff: { hasHandoffTool: resolvedToolIds.has(AGENT_HANDOFF_TOOL_ID) },
      conversations: {
        hasListTool: resolvedToolIds.has(AGENT_CONVERSATIONS_LIST_TOOL_ID),
        hasSendTool: resolvedToolIds.has('agent_conversation_send'),
        hasCommunicationsTool: resolvedToolIds.has('agent_communication_read'),
        hasReferenceTool: resolvedToolIds.has(CONVERSATION_REFERENCE_TOOL_ID),
        hasStartTool: resolvedToolIds.has(AGENT_CONVERSATION_START_TOOL_ID),
      },
      specialists: {
        hasDelegate: resolvedToolIds.has('delegate'),
        hasHistoryLookup: resolvedToolIds.has('history_lookup'),
        hasSpawnSubtask: resolvedToolIds.has('spawn_subtask'),
        hasSpecialistDelegate: resolvedToolIds.has('agent_specialist_delegate'),
        hasSpecialistStatus: resolvedToolIds.has('agent_specialist_status'),
      },
      outcomeJobs: await loadOutcomeJobPromptFacts(deps.prisma, context.run.outcomeJobId, resolvedToolIds),
      hasCardTool: hasCardPromptTools(resolvedToolIds),
      hasBrowserLoginRequestTool: browserLoginRequestPromptTools(resolvedToolIds),
      // Structural, from the resolved toolset and the agent row: the grant
      // verb is either in this run's schema or it is not. Global specialists
      // have fixed tools; an owner can change the PA's protected grants.
      canGrantBrowserTools: resolvedToolIds.has('agent_tool_access_set'),
      ownToolsetFixed: Boolean(context.agent.systemSlug),
      hasAccountConnectionsTool: resolvedToolIds.has('account_connections_list'),
      hasIntegrationGuide: true,
      hasPlatformSkills: resolvedToolIds.has('skills_list') && resolvedToolIds.has('skill_read'),
      todoFacts,
      memory: { hasSave: resolvedToolIds.has('memory_save'), hasSearch: resolvedToolIds.has('memory_search') },
      documents: documentsHome
        ? {
          ...documentsHome,
          toolIds: resolvedToolIds,
        }
        : undefined,
    }),
    mcpToolset,
    memories,
    resolvedToolIds,
    selectedOperationIds,
    toolPolicy,
  }
}
