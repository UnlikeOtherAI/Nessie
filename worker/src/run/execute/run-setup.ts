import { mergeInvestigationCitations } from './investigation-receipts.js'
import { investigationsForRun } from './context-investigations.js'
import { admitNarrativeInvestigations } from './narrative-investigation.js'
import { sentryTriagePrompt } from './sentry-triage-scope.js'
import { CFO_SLUG } from '@nessie/team-admin'
import { isDesignerRun } from './design-turn.js'
import { readContextView } from './context-state-store.js'
import { authorizeContextSources } from './context-source-authority.js'
import { createWorkerPersonReader } from '../person-displays.js'
import { loadRunAlwaysSkills } from './run-skill-admission.js'
import { loadRunSkillIndex } from './run-skill-index.js'
import { isUnattendedMailAutomation } from './mail-automation-outcome.js'
import { prepareContinuationBrowserSessions } from '../browser-cloud/continuation-sessions.js'
import { privateTodoRecallScopeForTools } from './agent-todo-disclosure.js'
import type { RunExecutionSetup } from './run-setup-contract.js'
import { holdsProjectWriteTools } from './run-tool-admission.js'
export { runArmToolIds, type RunExecutionSetup } from './run-setup-contract.js'
import { isSelectedTeam } from '@nessie/db'
import { markRecallsInjected } from '@nessie/memory'
import {
  AGENT_CONVERSATIONS_LIST_TOOL_ID, AGENT_CONVERSATION_START_TOOL_ID, AGENT_HANDOFF_TOOL_ID,
  CAPABILITY_USE_TOOL_ID, CONVERSATION_REFERENCE_TOOL_ID,
} from '@nessie/runtime'
import { APPROVAL_ACTIONS, type RunExecuteJobPayload } from '@nessie/schemas'
import { fileServiceFor } from '../file-service.js'
import { resolveRunLiveEntitlements, RunAuthorityUnavailableError } from '../run-live-authority.js'
import { DelegationReadDenied } from '../delegation/records.js'
import { deepCrmRoutingFacts } from './deepcrm-routing.js'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import { admitRunCheckpoint, buildCheckpointInjection, loadClaimedNarrativeCheckpoint } from './checkpoint.js'
import {
  buildMemoryContext,
  readsRoomHistoryAsRoom,
  retrieveRunRecall,
  runDelegationFacts,
} from './memory.js'
import { addedReplyRestriction } from './agent-message.js'
import type { ConversationReader } from './conversation-arrivals.js'
import { readSettledCard } from './prompt-conversation.js'
import { buildModelPrompt, loadConversation } from './prompt.js'
import { mailboxRoutingFactsOf } from './mailbox-routing.js'
import { buildAgentTodoFactsBlock } from './agent-todo-facts.js'
import { measurePromptSections } from './run-timing-stages.js'
import type { ProviderMessage } from '@nessie/runtime'
import { buildOneOnOnePlanBlock } from './one-on-one-plan.js'
import { QueueRetryAfterError, viewerSatisfiesBasis } from '@nessie/runtime'
import { openRunRequestedReads, resolveDisclosureViewer, withRunSourceAccess } from './disclosure-viewer.js'
import { loadEmailConversationContext } from './email-conversation-context.js'
import { isTicketWorkRun, ticketWorkRecallSkipped } from './ticket-work-setup.js'
import { confinedToOwnInput } from './own-input-confinement.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { browserLoginRequestPromptTools, hasCardPromptTools } from './agent-cards-prompt.js'
import { resolveRunTeamId } from '../pa-tools/access.js'
import { admitRunToolset, joinInOrder } from './run-setup-toolset.js'
import { loadEmailReplyConfinement, emailReplyConfinementPrompt } from './email-trigger-reply-confinement.js'
import { hasExplicitEngineeringSkillAssignment } from './development-docs.js'
import { loadSessionEngineeringContext, recordSessionCorrectionsInjected } from './session-corrections.js'
import { hasDevTicketLaunchTool } from '../dev-thread-authority.js'
import { loadFormOfAddress } from './form-of-address.js'
import { loadRunTimeZone } from './run-clock.js'
import { runConversationFacts } from './run-conversation-facts.js'
import { loadFinanceRoutingFacts } from './finance-routing.js'
import { triggerWordsDigestOf } from './trigger-words.js'
import { loadDevModelPreferencesAndFleet, shouldInjectDevModelPreferences } from './dev-model-preferences.js'
import { loadRunFinanceDocsContext } from './finance-docs.js'

// Everything the agentic loop needs, assembled once: the agent's toolset, its
// conversation window, recalled memories, any checkpoint left by an earlier
// incomplete run, and the resulting model prompt.

/** An operator write whose only reader is the person asking: a new project has them as its only member. */
const REQUESTER_OWNED_OPERATOR_WRITES: ReadonlySet<string> = new Set(['project_create'])

/**
 * Who the run reads as: the person's live entitlements (a UOA read) and the
 * viewer they decide, and the zone its conversation is stamped in.
 */
const resolveRunReader = async (deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext) => {
  const teamId = resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel })
  const timeZone = loadRunTimeZone(deps.prisma, {
    actorContext: payload.actorContext, organizationId: context.channel.organizationId,
    teamId: isSelectedTeam(teamId) ? teamId : null,
  })
  const effectiveUserId =
    payload.actorContext.actionContext.effectiveUserId
    ?? (payload.actorContext.actor.actorType === 'user'
      ? payload.actorContext.actor.actorId
      : undefined)
  const liveEntitlements = effectiveUserId
    ? await resolveRunLiveEntitlements(deps.prisma, {
      organizationId: context.channel.organizationId,
      actorContext: payload.actorContext,
      uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
      userId: effectiveUserId,
    })
    : undefined
  const viewer = await resolveDisclosureViewer(
    deps.prisma,
    payload,
    context.channel.organizationId,
    teamId,
    liveEntitlements,
  )
  return { liveEntitlements, timeZone: await timeZone, viewer }
}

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
    /** The trigger message's own words when the run is asked in them, else null (`RunRequest`, `trigger-words.ts`). */
    messageWords: string | null
    /** Whether a steer the run takes is waiting (`steeringProbeOf`); absent for a run that takes none. */
    steeringWaiting?: (() => Promise<boolean>) | undefined
    /** The message the run was asked in, whose thread labels an appended prompt. */
    trigger: { id: string; rootMessageId: string | null; createdAt?: Date | null }
  },
): Promise<RunExecutionSetup> => {
  context.mailAutomation = await isUnattendedMailAutomation(deps, payload, context)
  context.emailTriggerReply = await loadEmailReplyConfinement(deps.prisma, context, payload) ?? undefined
  if (!context.emailTriggerReply) {
    await loadRunAlwaysSkills(deps.prisma, context)
    await prepareContinuationBrowserSessions(deps.cloudBrowser, context.run.continuationOfRunId)
  }
  // The reader needs nothing tool admission decides, and tool admission never
  // reads the sink the reader's window is checked against, so the UOA read
  // runs beside the whole of it.
  const [admission, { liveEntitlements, timeZone, viewer }] = await joinInOrder(
    admitRunToolset(deps, payload, context, input),
    resolveRunReader(deps, payload, context),
  )
  const {
    executorToolset, explicitGoalIntent, liveRequester, mcpToolset, projectDelegatedToolIds, projectOperatorToolIds,
    resolvedToolIds, ticketWork, todoScope,
  } = admission
  const hasPlatformSkills = resolvedToolIds.has('skills_list') && resolvedToolIds.has('skill_read')
    && (!context.workerAssignment || context.workerAssignment.capabilityIds.includes('knowledge'))
    && !context.emailTriggerReply
  await loadRunSkillIndex(deps.prisma, context, hasPlatformSkills)
  // Project writers recall only what project readers have. Creating a project
  // for its requester alone does not make this run a shared project writer.
  const projectWriteRecall = holdsProjectWriteTools(
    new Set([
      ...projectDelegatedToolIds,
      ...[...projectOperatorToolIds].filter((toolId) => !REQUESTER_OWNED_OPERATOR_WRITES.has(toolId)),
    ]),
    resolvedToolIds,
  )
  // Stays after every toolset: which turns add a restriction is judged against
  // what the sink already holds, and the toolsets and reach facts write to it.
  // The same reader reads what arrives while the run works (`run-arrivals.ts`).
  // Only ordinary rooms can expand cards. Integrated rooms use their own access reader.
  const compactSettledCards = resolvedToolIds.has('message_history') && viewer.kind === 'user'
    && !context.channel.dashboardId && context.channel.systemChannelType !== 'client_channel'
  const reader: ConversationReader = {
    compactSettledCards,
    triggerMessageId: payload.messageId,
    ...(projectWriteRecall && liveRequester && !admission.ticketWorkRun && context.agent.agentKind === 'shared'
      && context.channel.projectId && context.channel.type === 'standard' && context.channel.visibility === 'public'
      && !context.channel.dmKey && !context.channel.dashboardId && !context.channel.systemChannelType
      && context.replyRootMessageId
      ? { devHistoryRootId: context.replyRootMessageId } : {}),
    sourceActor: payload.actorContext,
    readPeople: createWorkerPersonReader(deps.prisma, { actorContext: payload.actorContext,
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
    }, deps.personDisplays),
    agentId: context.agent.id,
    consumedSources: context.consumedSources,
    files: fileServiceFor(deps.prisma),
    organizationId: context.channel.organizationId,
    runId: context.run.id,
    threadId: context.run.threadId,
    timeZone,
    ...(context.emailTriggerReply || context.sentryTriageScope ? { withholdConversation: true } : {}),
    ...(admission.ticketWorkRun ? { ticketWorkAgentId: context.agent.id } : {}),
    ...(readsRoomHistoryAsRoom(runDelegationFacts(context), liveRequester)
      ? { addedRestriction: (scopes) => addedReplyRestriction(context, scopes) }
      : {}),
    viewer,
  }
  context.readSettledCard = compactSettledCards ? async ({ messageId, threadId, viewerUserId, consumedSources }) => {
    if (threadId !== reader.threadId) return null
    const { viewer } = await resolveRunReader(deps, payload, context)
    if (viewer.kind !== 'user' || viewer.userId !== viewerUserId) return null
    return readSettledCard(deps.prisma, { ...reader, consumedSources, viewer }, messageId)
  } : undefined
  const window = await loadConversation(deps.prisma, { ...reader, exchangeRootMessageId: context.replyRootMessageId })
  const conversation = window.turns
  // The trigger's words as the model was given them as its request, which a ticket steer must still read.
  context.triggerContentDigest = triggerWordsDigestOf(input)
  const citation = conversation.find(turn => turn.investigationCitation)?.investigationCitation
  if (citation) context.investigationCitations = mergeInvestigationCitations(context, [citation])
  // Every kickoff is built from the ticket: the run has read its project, so
  // what it writes outside that project's audience carries the project's basis.
  if (ticketWork) context.consumedSources.add({ scopeId: ticketWork.projectId, scopeType: 'project' })

  if (context.sentryTriageScope) context.consumedSources.add({
    scopeType: 'project', scopeId: context.sentryTriageScope.projectId,
  })

  // A `ticket.work` run recalls nothing: its context is its kickoff and the
  // filtered window above, and recall from its own thread would bring back
  // exactly the messages that filter keeps out (`ticketWorkRecallSkipped`).
  // Each delegated assignment has its own brief and thread. Automatically
  // recalling another assignment or the specialist's private DM defeats that isolation.
  // A customer's wake, and any untrusted event's wake, recalls nothing either:
  // what it answers from is what it reads through the tools it is allowed.
  // Package editing has its own private thread and checkpoint; unrelated recall must not enter shared authoring.
  const packageAuthoring = isDesignerRun(context)
  const recall = !packageAuthoring && !ticketWorkRecallSkipped(payload.actorContext)
    && !confinedToOwnInput(context, admission)
  const privateTodoScope = privateTodoRecallScopeForTools(todoScope, context.channel.id, resolvedToolIds, context.agent)
  // Mail is not a Message row, so a run woken by email would otherwise see only
  // the one-line reference. This is also where its disclosure scope is fed.
  const emailContext =
    context.emailConversationId && context.emailMailboxId
      ? await loadEmailConversationContext(deps.prisma, {
        agentId: context.agent.id,
        organizationId: context.channel.organizationId,
        teamId: context.channel.owningTeamId ?? payload.actorContext.tenant.teamId ?? null,
        userId: context.run.principalUserId ?? payload.actorContext.actionContext.effectiveUserId
          ?? (payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : null),
        uoaIdentity: payload.actorContext.actionContext.uoaIdentity, actorContext: payload.actorContext,
        consumedSources: context.consumedSources,
        conversationId: context.emailConversationId,
        mailboxId: context.emailMailboxId,
      })
      : null

  // Raw conversation history is searched on request, not automatically
  // (docs/standards/disclosure-boundaries.md → "Three settled choices"), so
  // automatic recall is this one indexed memory query and its one embedding.
  // Earlier conversations stay one deliberate read away — `message_search`,
  // `message_history`, `history_lookup` — which stamp the run like any read.
  // With the memory service set up for this agent, the person's card and what
  // was discovered join the same context (`retrieveRunRecall`).
  const recallAndMark = async () => {
    context.memoryRecallLatencyMs = 0
    if (!recall) return { learnedContext: null, memories: [], selected: undefined }
    context.recallFloor = { holdsProjectWriteTools: projectWriteRecall, privateTodoScope }
    const recallStarted = performance.now()
    const recalled = await retrieveRunRecall(deps, context, payload, input.prompt, liveEntitlements, {
      holdsProjectWriteTools: projectWriteRecall,
      optionalRecallViewer: viewer,
      privateTodoScope,
      toolNames: new Set([...resolvedToolIds, ...mcpToolset.entries.map(entry => entry.exposedName),
        ...executorToolset.handledNames]),
    })
    context.memoryRecallLatencyMs = performance.now() - recallStarted
    const injectedRecallIds = recalled.memories.flatMap((memory) => memory.recallId ? [memory.recallId] : [])
    if (injectedRecallIds.length > 0) {
      await markRecallsInjected(injectedRecallIds, context.run.id, deps.searchConfig.pool)
    }
    return recalled
  }
  // The checkpoint and approval reads are pure, so they wait beside recall.
  const runTeamId = resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel })
  const allowEng = !admission.clientsReply && !admission.confined && !context.run.delegationInvocationId
    && !context.emailTriggerReply && !input.isHandoffTurn
  const hasDevTools = hasDevTicketLaunchTool(resolvedToolIds)
  const hasExecTools = executorToolset.handledNames.size > 0
  const hasExplicitEngSkill = allowEng && !admission.ticketWorkRun && !hasDevTools && !hasExecTools
    ? await hasExplicitEngineeringSkillAssignment(deps.prisma, context.agent.id) : false
  const engineeringPlanning = hasExecTools || hasDevTools || hasExplicitEngSkill
  const devModelPreferencesPromise = shouldInjectDevModelPreferences({
    agentKind: context.agent.agentKind, ticketWorkRun: admission.ticketWorkRun, resolvedToolIds, engineeringPlanning,
    isHandoffTurn: input.isHandoffTurn, clientsReply: admission.clientsReply, confined: admission.confined,
    emailTriggerReply: Boolean(context.emailTriggerReply), sentryTriage: Boolean(context.sentryTriageScope),
  }) ? loadDevModelPreferencesAndFleet(deps.prisma, { organizationId: context.channel.organizationId,
    teamId: runTeamId, includeFleetCatalog: liveRequester && engineeringPlanning && !admission.ticketWorkRun })
    : Promise.resolve({ preferencesPrompt: null, fleetSummary: null })
  const [
    { learnedContext, memories, selected }, loadedCheckpoint, approvalInstruction, formOfAddress, finance,
  ] = await joinInOrder(
    recallAndMark(),
    // Admission or the canonical resumer already claimed this exact checkpoint
    // before setup could spend. Never repeat the conversation candidate claim:
    // a refused source/Goal handover must stay unclaimed. DeepWater launch
    // prompts remain byte-identical and exclude generic checkpoint injection.
    input.isHandoffTurn || context.emailTriggerReply
      ? Promise.resolve(null)
      : loadClaimedNarrativeCheckpoint(deps, payload, context),
    // Tool names are structural registry ids, not model-provided prose. The
    // continuation still replans through the model, but this durable fact makes
    // it deliberately re-issue the one call the human approved.
    payload.actorContext.approval?.approvalId
      ? deps.prisma.approvalRequest.findFirst({
        where: {
          action: APPROVAL_ACTIONS.toolInvoke, id: payload.actorContext.approval.approvalId,
          organizationId: context.channel.organizationId, status: 'approved',
        },
        select: { toolName: true },
      }).then((approval) => approval?.toolName
        ? `A human approved your proposed ${approval.toolName} call. Re-issue it to proceed.` : null)
      : Promise.resolve(null),
    // What the person this run works for asked to be called, read once here.
    loadFormOfAddress(deps.prisma, {
      actorContext: payload.actorContext, organizationId: context.channel.organizationId,
    }),
    loadFinanceRoutingFacts(deps.prisma, {
      actorContext: payload.actorContext, agentId: context.agent.id, toolIds: resolvedToolIds,
    }),
  )
  const { preferencesPrompt: devModelPreferences, fleetSummary: devFleetSummary } = await devModelPreferencesPromise
  const engScope = {
    agentId: context.agent.id, channelId: context.channel.id, includeTeamScope: !admission.ticketWorkRun,
    organizationId: context.channel.organizationId,
    projectId: ticketWork?.projectId ?? context.channel.projectId ?? null,
    runId: context.run.id, requesterUserId: payload.actorContext.actionContext.effectiveUserId ?? null,
    sessionId: context.run.threadId, teamId: runTeamId, viewer,
  }
  const allowFin = allowEng && !admission.ticketWorkRun
  const [sessionEngineering, sessionFinance] = await Promise.all([
    allowEng ? loadSessionEngineeringContext({
      consumedSources: context.consumedSources, hasDevTools, hasExplicitEngineeringSkill: hasExplicitEngSkill,
      hasExecutorTools: hasExecTools, isTicketWork: admission.ticketWorkRun,
      pool: deps.searchConfig?.pool, prisma: deps.prisma, scope: engScope,
    }) : { block: null, corrections: [], developmentDocs: [], memoryBlocks: [] },
    loadRunFinanceDocsContext({
      agentId: context.agent.id, allow: allowFin, consumedSources: context.consumedSources,
      isCfoAgent: context.agent.systemSlug === CFO_SLUG, prisma: deps.prisma, resolvedToolIds, scope: engScope,
    }),
  ])
  const memorySection = buildMemoryContext({ learned: learnedContext, memories, selected })
  const combinedMemoryText = [sessionEngineering.block, sessionFinance.block, memorySection.text].filter(Boolean).join('\n\n') || null
  context.hasProcedureIndex = memorySection.hasProcedureIndex
  const memoryBlocks = context.run.contextStrategy === 'agent_managed'
    ? [...sessionEngineering.memoryBlocks, ...sessionFinance.memoryBlocks, ...memorySection.blocks] : undefined
  if (memoryBlocks) context.memoryBlocks = new Map(memoryBlocks.map((block) => [block.text, block]))
  if (sessionEngineering.corrections.length > 0 && (combinedMemoryText || memoryBlocks?.length))
    await recordSessionCorrectionsInjected(deps.searchConfig?.pool, engScope, sessionEngineering.corrections)
  // Timing measures the sections the budget touches by their exact bytes, so
  // the per-call split survives the working view relabelling the transcript.
  const measured = (messages: ProviderMessage[]): ProviderMessage[] => {
    context.promptSections = measurePromptSections(messages, {
      memory: memorySection.sections, memoryBlocks,
      todoFacts: buildAgentTodoFactsBlock(admission.todoFacts ?? null),
    })
    return messages
  }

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
  const resumer = loadedCheckpoint
    ? await withRunSourceAccess(deps.prisma, viewer, loadedCheckpoint.basisScopes) : viewer
  let checkpoint = loadedCheckpoint
  if (checkpoint && !viewerSatisfiesBasis(checkpoint.basisScopes, resumer)) checkpoint = null
  if (checkpoint && context.conversationReturn && !viewerSatisfiesBasis(checkpoint.disclosureSources.map(
    source => ({ scopeType: 'channel', scopeId: source.sourceChannelId })), resumer)) checkpoint = null
  if (checkpoint) {
    // A narrative checkpoint may quote archived results as well as the current working view.
    // Its old scope stamp alone cannot prove a forgotten memory is still readable.
    const prior = await readContextView(deps.prisma, checkpoint.sourceRunId)
    if (!prior) checkpoint = null
    else {
      try {
        await admitNarrativeInvestigations(deps, payload, context, investigationsForRun(prior))
        await authorizeContextSources(deps, payload, context, prior.sourceReceipts)
        for (const receipt of prior.sourceReceipts) for (const version of receipt.versions) {
          context.consumedSources.recordAdmittedVersion?.(version)
        }
      } catch (error) {
        if (context.conversationReturn && (error instanceof QueueRetryAfterError
          || error instanceof RunAuthorityUnavailableError)) throw error
        checkpoint = null
      }
    }
  }
  // A fresh turn may omit unreadable notes. The return is completing that
  // exact work, so it must stop before inference if its evidence cannot pass.
  if (context.conversationReturn && loadedCheckpoint && !checkpoint) {
    throw new DelegationReadDenied('SPECIALIST_SOURCE_REVOKED')
  }
  // Its note may also quote local program output, which its basis cannot say
  // (`loadCheckpointHostOutputScopes`); admitting it re-stamps that too.
  if (checkpoint) {
    await admitRunCheckpoint(deps.prisma, context.consumedSources, checkpoint)
  }

  // Where this conversation sits is platform-assembled too, so it is read before the turn opens.
  const { text: conversationPlace, offerMove } = await runConversationFacts(deps.prisma, context,
    { payload, liveRequester, viewer, isHandoffTurn: input.isHandoffTurn, admission, resolvedToolIds })
  // Everything the platform assembles is in the sink now. On a live person's
  // own turn — reading as that person, not as someone they act for — what
  // enters from here on is what their request fetched, and a reply built only
  // on it is them sharing it with the room (rule 4, `roomShareOf`).
  openRunRequestedReads(context, payload, viewer, liveRequester)
  // The clock the prompt states, and the instant a working run's next clock is measured from.
  const preparedAt = new Date()
  // A suffix is the platform's, never part of the request the digest above was taken from.
  const prompt = context.emailTriggerReply ? `${input.prompt}\n\n${emailReplyConfinementPrompt(context.emailTriggerReply)}`
    : context.sentryTriageScope ? `${input.prompt}\n\n${sentryTriagePrompt(context.sentryTriageScope)}` : input.prompt

  const hasOperation = (id: string) => resolvedToolIds.has(id)
    && (!admission.selectedOperationIds || admission.selectedOperationIds.has(id))
  return {
    allowedToolIds: admission.allowedToolIds,
    explicitGoalIntent,
    offerMove,
    checkpoint,
    conversation: { reader, watermark: window.watermark, clockShownAt: preparedAt },
    identityToolIds: admission.identityToolIds,
    projectDelegatedToolIds,
    projectOperatorToolIds,
    liveRequester,
    executorToolset,
    initialMessages: measured(buildModelPrompt(conversation, context, prompt, combinedMemoryText, {
      memoryBlocks,
      formOfAddress,
      devModelPreferences,
      devFleetSummary,
      now: preparedAt,
      timeZone,
      creditCap: payload.creditBudgetIntent?.limitCredits ?? null,
      interactive: payload.interactive,
      explicitGoalIntent,
      trigger: input.trigger,
      approvalInstruction,
      emailConversation: emailContext?.block ?? null,
      checkpointNotes: checkpoint ? buildCheckpointInjection(checkpoint) : null,
      executorReach: isTicketWorkRun(payload.actorContext) && resolvedToolIds.has('dev_thread_read')
        ? null : admission.executorReach,
      ticketWork: isTicketWorkRun(payload.actorContext),
      conversationPlace,
      replyPlan: buildOneOnOnePlanBlock(context.oneOnOnePlan),
      deepCrm: input.isHandoffTurn ? null : deepCrmRoutingFacts(mcpToolset, resolvedToolIds),
      finance: input.isHandoffTurn ? null : finance,
      routing: {
        hasDelegate: resolvedToolIds.has('delegate'),
        researchTools: mcpToolset.managedResearchToolNames,
        hasCardPost: resolvedToolIds.has('card_post'),
        hasWebSearch: resolvedToolIds.has('web_search'),
        hasWebFetch: resolvedToolIds.has('web_fetch'),
        hasCapabilityUse: resolvedToolIds.has(CAPABILITY_USE_TOOL_ID),
        isHandoffTurn: input.isHandoffTurn,
      },
      mailbox: mailboxRoutingFactsOf(resolvedToolIds),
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
        hasSpecialistHire: resolvedToolIds.has('agent_specialist_hire'),
        hasSpecialistStatus: resolvedToolIds.has('agent_specialist_status'),
      },
      outcomeJobs: admission.outcomeJobs,
      hasCardTool: hasCardPromptTools(resolvedToolIds),
      hasBrowserLoginRequestTool: browserLoginRequestPromptTools(resolvedToolIds),
      // Structural, from the resolved toolset and the agent row: the grant
      // verb is either in this run's schema or it is not. Global specialists
      // have fixed tools; an owner can change the PA's protected grants.
      canGrantBrowserTools: resolvedToolIds.has('agent_tool_access_set'),
      ownToolsetFixed: Boolean(context.agent.systemSlug),
      hasAccountConnectionsTool: resolvedToolIds.has('account_connections_list'),
      hasScheduleTask: liveRequester && !admission.clientsReply && hasOperation('schedule_task'),
      hasCalendarUpdate: hasOperation('calendar_event_update'),
      hasCalendarSearch: hasOperation('calendar_events_list'),
      hasIntegrationGuide: true,
      hasPlatformSkills,
      hasCapabilityWorkers: resolvedToolIds.has(CAPABILITY_USE_TOOL_ID),
      todoFacts: admission.todoFacts,
      memory: { hasSave: resolvedToolIds.has('memory_save'), hasSearch: resolvedToolIds.has('memory_search'),
        hasRead: resolvedToolIds.has('memory_read') },
      documents: admission.documentsHome
        ? {
          ...admission.documentsHome,
          toolIds: resolvedToolIds,
        }
        : undefined,
    })),
    mcpToolset,
    memories,
    resolvedToolIds,
    selectedOperationIds: admission.selectedOperationIds,
    toolPolicy: admission.toolPolicy,
  }
}
