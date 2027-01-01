import { parseOrganizationId, type RunExecuteJobPayload } from '@nessie/schemas'
import { collectToolOriginalOutputs } from '../tool-original-output.js'
import { executeBuiltinTool } from '../tools.js'
import { summarizeToolInput } from '../tool-util.js'
import { buildToolActorContext } from './policy.js'
import type { ToolActorContext, ToolAuthorizationDecision } from './tool-authorization.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { RunInference } from './run-inference.js'
import type { InvocationRecord } from '@nessie/runtime'

/**
 * Execution-only authority added by the authorization chokepoint. These flags
 * are never derived from a model-provided tool payload.
 */
export type GmailSendAuthorization = {
  researchCatalog?: import('@nessie/runtime').ToolCatalog
  researchPrepared?: boolean
  signal?: AbortSignal
  expiresBy?: Date
  hostedEmailSend?: import('./hosted-email-send.js').HostedEmailSendCapability
  gmailDraftSendApproved?: true
  ticketPublicationReceipt?: import('@nessie/team-admin').TicketPublicationReceipt
}

type BuiltinRuntimeContextInput = {
  deps: ExecutionDependencies
  payload: RunExecuteJobPayload
  context: RunContext
  resolvedBuiltinToolIds: ReadonlySet<string>
  devCodingToolset?: import('../executor-toolset.js').ExecutorToolset
  inference?: RunInference
  invocationSink?: InvocationRecord[]
}

/**
 * Builds the complete runtime context passed to builtin tools. Keeping this
 * boundary outside the agent loop makes the latter responsible only for
 * deciding when a tool runs, while this module carries approved capabilities
 * through to the handler that consumes them.
 */
export const createBuiltinToolExecutor = ({
  deps,
  payload,
  context,
  resolvedBuiltinToolIds,
  inference, invocationSink, devCodingToolset,
}: BuiltinRuntimeContextInput) => {
  const buildContext = (
    toolActorContext: ToolActorContext,
    toolCallId: string,
    authorization: GmailSendAuthorization = {},
  ) => {
    // Resolve only after the abort check; captured source owns every builtin model call.
    const personal = context.run.personalInferenceSnapshot != null
    return ({
    ...(inference?.lowCostHelper?.configured ? { lowCostHelper: async (
      work: import('../tool-types.js').LowCostHelperWork,
      messages: import('@nessie/runtime').ProviderMessage[], signal?: AbortSignal,
    ) => {
      if (!context.admitProviderContext) throw new Error('The low-cost helper requires admitted source context.')
      const admitted = await context.admitProviderContext(messages)
      const result = await inference.lowCostHelper!.run(work, admitted,
        { signal, utilityPurpose: 'utility', responseFormat: { type: 'json_object' } })
      invocationSink?.push(...result.invocations)
      const actual = result.invocations.at(-1)
      if (!actual) throw new Error('The low-cost helper did not return model provenance.')
      return { text: result.outputText, model: actual.model, provider: actual.provider }
    } } : {}),
    mayClassify: Boolean(inference?.decide),
    personDisplays: deps.personDisplays,
    uoaAssuranceResolver: deps.uoaAssuranceResolver,
    humanAuthorityAdmission: deps.humanAuthorityAdmission, personalInferenceConfig: deps.personalInferenceConfig,
    agentId: context.agent.id,
    admittedSkillIds: context.admittedSkillIds,
    admittedSkillReleases: context.admittedSkillReleases,
    agentKind: context.agent.agentKind,
    resolvedBuiltinToolIds,
    atRestEncryptionKeyRing: deps.atRestEncryptionKeyRing,
    actorContext: toolActorContext,
    clientsIdentityOperation: deps.clientsIdentityOperation,
    financeNativeAgent: deps.financeNativeAgent,
    ...authorization,
    channel: {
      id: context.channel.id,
      dashboardId: context.channel.dashboardId ?? null,
      organizationId: parseOrganizationId(context.channel.organizationId),
      systemChannelType: context.channel.systemChannelType,
      teamId: context.channel.teamId ?? null,
      projectId: context.channel.projectId ?? null,
      dmKey: context.channel.dmKey ?? null,
      owningTeamId: context.channel.owningTeamId ?? null,
    },
    agentIdentity: {
      ownerUserId: context.agent.ownerUserId ?? null,
      visibility: (context.agent.visibility === 'private' ? 'private' : 'team') as
        'private' | 'team',
    },
    cloudBrowser: deps.cloudBrowser,
    teamData: deps.teamData,
    subscriptionSecrets: deps.subscriptionSecrets,
    consumedSources: context.consumedSources,
    documentStream: deps.documentStream,
    pageDrafts: deps.pageDrafts,
    // Collaboration presence: the run's registry (left at its end) and the
    // shared LISTEN connection `kb_page_presence` listens on.
    presence: deps.presence,
    pgListener: deps.pgListener,
    devCodingToolset,
    executorCommandEncryptionSecret: deps.executorCommandEncryptionSecret,
    // The same deployment secret; named separately so its one purpose is
    // legible at the call sites that use it.
    boardSourceEncryptionSecret: deps.executorCommandEncryptionSecret,
    learnedMemory: deps.learnedMemory ?? null,
    ledgerIdentity: deps.ledgerIdentity ?? null,
    mcpSecrets: deps.mcpSecrets,
    memoryCaptureConfig: personal ? undefined : {
      lexicalOnly: deps.searchConfig.lexicalOnly,
      modelClient: deps.modelClient,
      pool: deps.searchConfig.pool,
      ...(deps.decisionClient ? { decisionClient: deps.decisionClient } : {}),
    },
    modelClient: personal ? undefined : deps.modelClient,
    prisma: deps.prisma,
    realtimeTransport: deps.realtimeTransport,
    run: {
      id: context.run.id,
      interactive: payload.interactive === true,
      // Who the turn names, for the project-operator re-check at each call.
      ...(payload.batchMessageIds ? { batchMessageIds: payload.batchMessageIds } : {}),
      ...(payload.resumedByUserId ? { resumedByUserId: payload.resumedByUserId } : {}),
      messageId: payload.messageId,
      principalUserId: context.run.principalUserId,
      originatingUserId:
        toolActorContext.actionContext.effectiveUserId
        ?? (
          toolActorContext.actor.actorType === 'user'
            ? toolActorContext.actor.actorId
            : null
        ),
      peerDelegationDepth: payload.actorContext.actionContext.purpose === 'agent.peer_delegation'
        ? Number(payload.actorContext.actionContext.correlationId ?? 0)
        : null,
      threadId: context.run.threadId,
    },
    runContext: context,
    toolCallId,
    researchCatalog: authorization.researchCatalog, researchPrepared: authorization.researchPrepared,
    })
  }

  deps.pageDrafts?.bind((toolName, toolCallId) =>
    buildContext(buildToolActorContext(payload.actorContext, context, toolName), toolCallId))

  const execute = (
    toolName: string,
    args: Record<string, unknown>,
    toolActorContext: ToolActorContext,
    toolCallId: string,
    authorization?: GmailSendAuthorization,
  ) => {
    authorization?.signal?.throwIfAborted()
    return collectToolOriginalOutputs(() => executeBuiltinTool(
      toolName,
      args,
      buildContext(toolActorContext, toolCallId, authorization),
    ))
  }

  return {
    execute,
    executeAuthorized: (
      toolName: string,
      args: Record<string, unknown>,
      toolCallId: string,
      authorization: Extract<ToolAuthorizationDecision, { decision: 'allow' }>,
      execution?: Pick<GmailSendAuthorization, 'signal' | 'expiresBy' | 'researchCatalog' | 'researchPrepared'>,
    ) =>
      execute(toolName, args, authorization.toolActorContext, toolCallId, {
        hostedEmailSend: authorization.hostedEmailSend,
        gmailDraftSendApproved: authorization.gmailDraftSendApproved,
        ticketPublicationReceipt: authorization.ticketPublicationReceipt,
        ...execution,
      }),
  }
}

/** Keeps approval suspension formatting beside the runtime authorization path. */
export const buildApprovalSuspensionResult = (
  args: Record<string, unknown>,
  authorization: Extract<ToolAuthorizationDecision, { decision: 'suspend' }>,
) => ({
  inputSummary: summarizeToolInput(args),
  output: 'Tool execution is waiting for human approval.',
  pendingApproval: {
    approvalId: authorization.approval.id,
    notice: authorization.approval.notice,
    toolName: authorization.approval.toolName,
  },
  success: false,
})
