import type { BrowserBoundaryReviewer } from '../browser-cloud/boundary-review.js'
import { parseOrganizationId, type RunExecuteJobPayload } from '@nessie/schemas'
import { executeBuiltinTool } from '../tools.js'
import { summarizeToolInput } from '../tool-util.js'
import type { ToolActorContext, ToolAuthorizationDecision } from './tool-authorization.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Execution-only authority added by the authorization chokepoint. These flags
 * are never derived from a model-provided tool payload.
 */
export type GmailSendAuthorization = {
  disclosureShareAuthorized?: true
  gmailDraftSendApproved?: true
  gmailDraftSendStandingAuthorized?: true
}

type BuiltinRuntimeContextInput = {
  deps: ExecutionDependencies
  payload: RunExecuteJobPayload
  context: RunContext
  resolvedBuiltinToolIds: ReadonlySet<string>
  browserBoundaryReviewer?: BrowserBoundaryReviewer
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
  browserBoundaryReviewer,
}: BuiltinRuntimeContextInput) => {
  const reviewVerdicts = new Map<string, Promise<'reads' | 'could_commit'>>()
  const cachedBrowserReviewer: BrowserBoundaryReviewer = async (page) => {
    if (!browserBoundaryReviewer) return 'could_commit'
    let origin: string
    try { origin = new URL(page.url).origin } catch { return 'could_commit' }
    const key = JSON.stringify([origin, page.role, page.name])
    let verdict = reviewVerdicts.get(key)
    if (!verdict) {
      verdict = browserBoundaryReviewer(page).catch(() => 'could_commit' as const)
      reviewVerdicts.set(key, verdict)
    }
    return verdict
  }
  const buildContext = (
    toolActorContext: ToolActorContext,
    toolCallId: string,
    authorization: GmailSendAuthorization = {},
  ) => ({
    agentId: context.agent.id,
    agentKind: context.agent.agentKind,
    resolvedBuiltinToolIds,
    atRestEncryptionKeyRing: deps.atRestEncryptionKeyRing,
    actorContext: toolActorContext,
    ...authorization,
    channel: {
      id: context.channel.id,
      dashboardId: context.channel.dashboardId ?? null,
      organizationId: parseOrganizationId(context.channel.organizationId),
      systemChannelType: context.channel.systemChannelType,
      teamId: context.channel.teamId ?? null,
      projectId: context.channel.projectId ?? null,
      owningTeamId: context.channel.owningTeamId ?? null,
    },
    agentIdentity: {
      ownerUserId: context.agent.ownerUserId ?? null,
      visibility: (context.agent.visibility === 'private' ? 'private' : 'team') as
        'private' | 'team',
    },
    cloudBrowser: deps.cloudBrowser,
    browserBoundaryReviewer: cachedBrowserReviewer,
    subscriptionSecrets: deps.subscriptionSecrets,
    consumedSources: context.consumedSources,
    documentStream: deps.documentStream,
    executorCommandEncryptionSecret: deps.executorCommandEncryptionSecret,
    // The same deployment secret; named separately so its one purpose is
    // legible at the call sites that use it.
    boardSourceEncryptionSecret: deps.executorCommandEncryptionSecret,
    learnedMemory: deps.learnedMemory ?? null,
    ledgerIdentity: deps.ledgerIdentity ?? null,
    mcpSecrets: deps.mcpSecrets,
    memoryCaptureConfig: {
      modelClient: deps.modelClient,
      pool: deps.searchConfig.pool,
      ...(deps.decisionClient ? { decisionClient: deps.decisionClient } : {}),
    },
    modelClient: deps.modelClient,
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
  })

  const execute = (
    toolName: string,
    args: Record<string, unknown>,
    toolActorContext: ToolActorContext,
    toolCallId: string,
    authorization?: GmailSendAuthorization,
  ) =>
    executeBuiltinTool(
      toolName,
      args,
      buildContext(toolActorContext, toolCallId, authorization),
    )

  return {
    execute,
    executeAuthorized: (
      toolName: string,
      args: Record<string, unknown>,
      toolCallId: string,
      authorization: Extract<ToolAuthorizationDecision, { decision: 'allow' }>,
    ) =>
      execute(toolName, args, authorization.toolActorContext, toolCallId, {
        gmailDraftSendApproved: authorization.gmailDraftSendApproved,
        gmailDraftSendStandingAuthorized: authorization.gmailDraftSendStandingAuthorized,
        disclosureShareAuthorized: authorization.disclosureShareAuthorized,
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
