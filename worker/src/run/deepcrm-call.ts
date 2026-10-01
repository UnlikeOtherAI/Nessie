import type { PrismaClient } from '@prisma/client'
import type { McpToolCallContinuation } from '@nessie/mcp-client'
import type {
  DeepCrmMcpIdentityService,
  LedgerAttribution,
  PgRealtimeTransport,
  OriginalMcpExecution,
} from '@nessie/runtime'
import type { AuthorizedActionContext, DeepCrmGuideText } from '@nessie/schemas'

import type { ConsumedSourceSink } from './execute/disclosure-basis.js'
import { deepCrmResultAudienceScopes, recordMcpSourceScope } from './mcp-disclosure.js'
import { recordMcpConnectorUsage } from './mcp-usage.js'
import {
  classifyDeepCrmCallFailure,
  DEEP_CRM_CALL_TIMEOUT_MS,
  deepCrmCallTransport,
  readDeepCrmAnswer,
  type DeepCrmAnswer,
  type DeepCrmCallFailure,
  type DeepCrmToolCaller,
} from './deepcrm-transport.js'
import type { ToolApprovalSuspension } from './tool-batch.js'
import type { AgenticToolResult } from './tool-types.js'
import { recheckOriginalDeepCrmCall, type OriginalDeepCrmCall } from './deepcrm-original-call.js'

/**
 * One signed DeepCRM call from an agent run, shared by the forwarding
 * dispatch, the approval continuation and the Task follow-ups
 * (docs/plans/2026-09-28-deepcrm-agent-tools/identity-and-forwarding.md →
 * "The worker's forwarding dispatch", steps 2–5): sign, call, meter, and
 * stamp what the answer disclosed.
 */

/** The DeepCRM team a run holds tools for. */
export type DeepCrmTeamFacts = {
  /** Nessie's team id; the connector's scope. */
  teamId: string
  teamName: string
  /** The team's managed connector, for usage rows. */
  instanceId: string
  externalOrgId: string
  externalTeamId: string
  /** DeepCRM's help, templates and prompts as the last sync stored them. */
  guides: DeepCrmGuideText[]
}

/** What an approval request and its card need to know about the run. */
export type DeepCrmRunFacts = {
  runId: string
  taskId: string
  threadId: string
  messageId: string
  interactive: boolean
  agentName: string
  channel: { id: string; projectId: string | null; systemChannelType: string | null }
}

export type DeepCrmRealtime = Pick<PgRealtimeTransport, 'publishWs'>

export type DeepCrmCallContext = {
  prisma: PrismaClient
  organizationId: string
  agentId: string
  actorContext: AuthorizedActionContext
  attribution: LedgerAttribution
  consumedSources?: ConsumedSourceSink
  identity: DeepCrmMcpIdentityService
  mcpUrl: string
  callTool: DeepCrmToolCaller
  run: DeepCrmRunFacts
  team: DeepCrmTeamFacts
  realtime?: DeepCrmRealtime
  originalExecution: OriginalMcpExecution
  originalCall: OriginalDeepCrmCall
}

/** A dispatch's answer: an ordinary tool result, or one that parks the run on an approval. */
export type DeepCrmToolResult = AgenticToolResult & { pendingApproval?: ToolApprovalSuspension }

/** The UOA identity a call is signed as: the run's person, or the approver of a continuation. */
export type DeepCrmSigner = { subject: string; tokenVersion: number }

export type DeepCrmCallOutcome =
  | { ok: true; answer: DeepCrmAnswer }
  | { ok: false; failure: DeepCrmCallFailure }

/**
 * The request id DeepCRM records: the run's own, plus the tool-call id that
 * makes it one call.
 */
export const deepCrmRequestId = (actorContext: AuthorizedActionContext, toolCallId: string): string =>
  `${actorContext.actionContext.requestId}:${toolCallId}`

/**
 * Sign one `tools/call` as `signer` with the agent's provenance and send it.
 * `args` must already be `deepCrmToolArguments(...)`: the hash is taken over
 * exactly what goes on the wire. A continuation's answers ride beside the
 * arguments and never enter the hash.
 */
export const callDeepCrmSigned = async (
  ctx: DeepCrmCallContext,
  input: {
    signer: DeepCrmSigner
    tool: string
    args: Record<string, unknown>
    /** The provenance tool-call id DeepCRM records: the provider's, or `approval:<id>`. */
    toolCallId: string
    continuation?: McpToolCallContinuation
  },
): Promise<DeepCrmCallOutcome> => {
  const revalidate = () => recheckOriginalDeepCrmCall(ctx.originalCall, input.signer)
  await revalidate()
  let headers: Record<string, string>
  try {
    headers = await ctx.identity.agentToolCallHeaders({
      identity: input.signer,
      team: { externalOrgId: ctx.team.externalOrgId, externalTeamId: ctx.team.externalTeamId },
      audience: ctx.mcpUrl,
      tool: input.tool,
      args: input.args,
      requestId: deepCrmRequestId(ctx.actorContext, input.toolCallId),
      provenance: { agentId: ctx.agentId, runId: ctx.run.runId, toolCallId: input.toolCallId },
    })
    await revalidate()
  } catch (error) {
    await revalidate()
    return { ok: false, failure: logFault(classifyDeepCrmCallFailure(error)) }
  }
  const startedAt = Date.now()
  const usage = async (success: boolean) => {
    await revalidate()
    await recordMcpConnectorUsage(ctx.prisma, ctx.attribution, { connectorId: ctx.team.instanceId,
      latencyMs: Date.now() - startedAt, operation: input.tool, success })
    await revalidate()
  }
  try {
    await revalidate()
    const result = await ctx.callTool({
      transport: deepCrmCallTransport({ identity: ctx.identity, mcpUrl: ctx.mcpUrl, headers }),
      toolName: input.tool,
      args: input.args,
      timeoutMs: DEEP_CRM_CALL_TIMEOUT_MS,
      ...(input.continuation ? { continuation: input.continuation } : {}),
      originalExecution: ctx.originalExecution, revalidate,
    })
    await revalidate()
    await usage(!result.isError)
    return { ok: true, answer: readDeepCrmAnswer(result) }
  } catch (error) {
    await revalidate()
    await usage(false)
    return { ok: false, failure: logFault(classifyDeepCrmCallFailure(error)) }
  }
}

/** A deployment fault is an operator's to fix; the model still gets a sentence, the log gets why. */
const logFault = (failure: DeepCrmCallFailure): DeepCrmCallFailure => {
  if (failure.kind === 'fault') console.error('[worker.deep-crm] DeepCRM call refused by configuration', failure.reason)
  return failure
}

/**
 * What an answer disclosed: the connector's team scope always, and the
 * person's own scope when DeepCRM returned a record only named people see.
 */
export const recordDeepCrmSources = async (
  ctx: Pick<DeepCrmCallContext, 'prisma' | 'consumedSources' | 'organizationId' | 'run' | 'team' | 'originalCall'>,
  structured: unknown,
  personUserId: string,
): Promise<void> => {
  await recheckOriginalDeepCrmCall(ctx.originalCall)
  await recordMcpSourceScope(ctx.prisma, ctx.consumedSources, { scopeType: 'team', scopeId: ctx.team.teamId },
    { id: ctx.run.channel.id, organizationId: ctx.organizationId })
  for (const scope of deepCrmResultAudienceScopes(structured, personUserId)) ctx.consumedSources?.add(scope)
  await recheckOriginalDeepCrmCall(ctx.originalCall)
}
