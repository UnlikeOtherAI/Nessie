import {
  attributionFromActorContext,
  recordConnectorUsage,
  type ConnectorType,
  type ConnectorUsage,
} from '@nessie/runtime'
import {
  SUPPORT_TRIAGE,
  parseAgentId,
  parseRunId,
  redactDetectedSecrets,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { hasInvestigation } from './investigation-receipts.js'
import { buildScopes } from './scopes.js'
import type { ExecutionDependencies, RunContext } from './types.js'

// Builtin tools that reach an external/third-party service. Each call is copied
// to Nessie's operational connector telemetry for local diagnostics and
// budgets. It is never commercial/invoice authority: Ledger records raw
// provider usage at the outbound chokepoint and UOA alone rates it. Tools not
// listed here are internal (messaging, files, scheduling).
const CONNECTOR_TYPE_BY_TOOL: Record<string, ConnectorType> = {
  web_search: 'web_search',
  web_fetch: 'web_fetch',
  http_fetch: 'http',
}

export const ticketToolHasPrivateContent = (name: string) =>
  ['dev_thread_start', 'dev_thread_send', 'dev_thread_move', 'dev_thread_coordinate', 'dev_thread_read'].includes(name)

export const CORRECTABLE_TOOL_FAILURE_EVENT = 'run.tool_correctable_failure'
export const CORRECTABLE_TOOL_FAILURE_REVOKED_EVENT = 'run.tool_correctable_failure_revoked'

type ToolEndInput = {
  durationMs: number
  inputSummary: string
  outputPreview: string
  startedAt: Date
  success: boolean
  toolName: string
  connectorUsage?: ConnectorUsage
  toolCallRecordId?: string
  correctable?: true
}

const persistToolOutcome = async (
  database: PrismaClient | Prisma.TransactionClient,
  context: RunContext,
  input: ToolEndInput,
): Promise<string> => {
  const endedAt = new Date()
  const inputSummary = redactDetectedSecrets(input.inputSummary)
  const outputPreview = redactDetectedSecrets(input.outputPreview)
  let toolCallId: string
  if (input.toolCallRecordId) {
    const updated = await database.toolCall.updateMany({
      where: {
        agentId: context.agent.id,
        id: input.toolCallRecordId,
        runId: context.run.id,
      },
      data: {
        durationMs: input.durationMs,
        endedAt,
        inputSummary,
        outputPreview,
        success: input.success,
      },
    })
    if (updated.count !== 1) {
      throw new Error('Executor ToolCall record is unavailable.')
    }
    toolCallId = input.toolCallRecordId
  } else {
    const created = await database.toolCall.create({
      data: {
        agentId: context.agent.id,
        durationMs: input.durationMs,
        endedAt,
        inputSummary,
        outputPreview,
        runId: context.run.id,
        startedAt: input.startedAt,
        success: input.success,
        toolName: input.toolName,
      },
      select: { id: true },
    })
    toolCallId = created.id
  }

  if (context.mailAutomation && !input.success && input.correctable) {
    // The failed ToolCall remains visible. Its structural correction receipt
    // commits beside it, so a crash cannot turn a discovery correction into
    // an unresolved mail action failure at completion.
    await database.taskEvent.createMany({ data: [{ id: toolCallId, taskId: context.task.id,
      eventType: CORRECTABLE_TOOL_FAILURE_EVENT,
      payload: { runId: context.run.id, toolCallId },
    }], skipDuplicates: true })
  } else if (context.mailAutomation && !input.success && input.toolCallRecordId) {
    // Executor status/error settlement can reuse its ToolCall. An older
    // correction receipt must never hide that row's real failure. Append the
    // revocation beside the update, preserving the original audit receipt.
    await database.taskEvent.create({ data: { taskId: context.task.id,
      eventType: CORRECTABLE_TOOL_FAILURE_REVOKED_EVENT,
      payload: { runId: context.run.id, toolCallId },
    } })
  }
  return toolCallId
}

export const recordToolEnd = async (
  deps: ExecutionDependencies,
  context: RunContext,
  actorContext: AuthorizedActionContext,
  input: ToolEndInput,
): Promise<string> => {
  // Support ticket reads can contain revocable report summaries. Activity
  // previews have no per-report access check, so never persist that text.
  const activity = hasInvestigation(context) ? { ...input, toolName: 'tool', inputSummary: '', outputPreview: '' }
    : actorContext.actionContext.purpose === SUPPORT_TRIAGE || ticketToolHasPrivateContent(input.toolName)
      ? { ...input, inputSummary: '', outputPreview: '' } : input
  const persist = (database: PrismaClient | Prisma.TransactionClient) => persistToolOutcome(database, context, activity)
  const toolCallId = context.mailAutomation && !input.success && (input.correctable || input.toolCallRecordId)
    ? await deps.prisma.$transaction(persist) : await persist(deps.prisma)

  const connectorType =
    input.connectorUsage?.connectorType ?? CONNECTOR_TYPE_BY_TOOL[input.toolName]
  if (connectorType) {
    await recordConnectorUsage(deps.prisma, {
      attribution: attributionFromActorContext(actorContext, {
        agentId: context.agent.id,
        runId: context.run.id,
      }),
      event: {
        ...(input.connectorUsage ?? {}),
        connectorType,
        operation: input.connectorUsage?.operation ?? input.toolName,
        success: input.success,
        latencyMs: input.durationMs,
      },
    }).catch((err) => {
      // Best-effort operational capture; never break the run when the local
      // telemetry write fails, but keep the loss visible.
      console.error('[worker.ledger] connector usage write failed', err)
    })
  }

  await deps.realtimeTransport.publishWs(buildScopes(context), {
    data: {
      agentId: parseAgentId(context.agent.id),
      durationMs: input.durationMs,
      runId: parseRunId(context.run.id),
      success: input.success,
      toolName: activity.toolName,
    },
    event: 'agent.tool.end',
  })
  return toolCallId
}
