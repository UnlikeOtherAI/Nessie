import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  BoundaryNoticeSchema,
  type AuthorizedActionContext,
  type BoundaryNotice,
  type BoundaryNoticeReason,
} from '@nessie/schemas'

import type { AgenticToolResult } from '../tools.js'
import type { McpToolEntry } from '../mcp-toolset.js'
import { createAgentMessage, runReplyBasis } from './agent-message.js'
import { financialBoundaryRefusal } from './financial-boundary.js'
import { emitWorkerAuditEvent, toolDeniedResult } from './policy.js'
import type { RunContext } from './types.js'

/*
 * What a refusal of a drafts-only run leaves behind
 * (docs/standards/financial-boundary.md → "What a person sees"): every refusal
 * is a hash-chained `boundary.denied` audit row, and the first refusal of a
 * kind in a run is one server-written notice in its conversation, for the
 * person the run acts for. Never model text: the notice carries a reason, a
 * host or a tool's label, and the agent's name, and nothing from the call.
 */

/** Which layer refused: tool dispatch here, the cloud browser's fence later. */
export type FinancialBoundaryLayer = 'dispatch' | 'browser'

const SENTENCE: Record<BoundaryNoticeReason, (notice: BoundaryNotice) => string> = {
  payment_page: (notice) => `${notice.agentName} tried to open a payment page on ${notice.target}.`,
  blocked_site: (notice) => `${notice.agentName} tried to open ${notice.target}, which it may not use.`,
  write_tool: (notice) => `${notice.agentName} tried to use ${notice.target}, which can change money or records.`,
  write_request: (notice) => `${notice.agentName} tried to send data to ${notice.target}.`,
  risky_action: (notice) => `${notice.agentName} tried an action on ${notice.target} that could buy, pay or approve.`,
}

/** The notice's plain-text twin, for search, push and the model's later turns. */
const noticeText = (notice: BoundaryNotice): string =>
  `Stopped by the drafts-only boundary. ${SENTENCE[notice.reason](notice)} `
  + 'It can prepare drafts. It can never approve, pay or buy.'

/**
 * Once per run, reason and target, held by the messages table's own
 * `(thread_id, client_message_id)` uniqueness — so it holds across replicas
 * and a crash-resumed run, not just within one process.
 */
const noticeKey = (runId: string, reason: BoundaryNoticeReason, target: string): string =>
  `boundary-notice:${runId}:${reason}:${createHash('sha256').update(target).digest('hex').slice(0, 32)}`

const postBoundaryNotice = async (
  prisma: PrismaClient,
  context: RunContext,
  personId: string,
  input: { reason: BoundaryNoticeReason; target: string },
): Promise<void> => {
  try {
    const notice = BoundaryNoticeSchema.parse({
      agentName: context.agent.name.trim().slice(0, 120) || 'This agent',
      boundary: 'drafts_only',
      reason: input.reason,
      schemaVersion: 1,
      target: input.target,
    })
    // Stamped for the person the run acts for, on the message alone: the
    // run's own sink is not widened, so its later replies keep their audience.
    await createAgentMessage(prisma, context, {
      agentId: context.agent.id,
      basis: [...runReplyBasis(context), { scopeId: personId, scopeType: 'user' }],
      clientMessageId: noticeKey(context.run.id, input.reason, notice.target),
      content: noticeText(notice),
      metadata: { boundaryNotice: notice },
      role: 'assistant',
      threadId: context.run.threadId,
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return
    console.error('[worker.financial-boundary] could not post the boundary notice', error)
  }
}

/**
 * Record one refusal: the audit row always, and the notice when the run acts
 * for a person and has not already posted this one. The browser layer calls
 * this for its own refusals with `layer: 'browser'`.
 */
export const recordFinancialBoundaryRefusal = async (
  prisma: PrismaClient,
  context: RunContext,
  actorContext: AuthorizedActionContext,
  input: { layer: FinancialBoundaryLayer; reason: BoundaryNoticeReason; target: string },
): Promise<void> => {
  // The notice's own bound: a host or a label, at most 120 characters.
  const target = input.target.trim().slice(0, 120)
  await emitWorkerAuditEvent(prisma, actorContext, {
    action: 'boundary.denied',
    metadata: { agentId: context.agent.id, layer: input.layer, reason: input.reason, runId: context.run.id, target },
    outcome: 'denied',
    reason: input.reason,
    resourceId: context.run.id,
    resourceType: 'run',
  })
  const personId = actorContext.actionContext.effectiveUserId
  if (personId && target) await postBoundaryNotice(prisma, context, personId, { reason: input.reason, target })
}

/**
 * The confinement as `authorizeToolExecution` runs it: null when the call is
 * inside the boundary, otherwise the refusal recorded and the `tool_denied`
 * result the model receives. It is a refusal, never an approval request, so
 * nothing downstream can turn it into one.
 */
export const refuseOutsideFinancialBoundary = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  context: RunContext,
  input: { args: Record<string, unknown>; mcpEntries?: readonly McpToolEntry[]; toolName: string },
): Promise<{ decision: 'deny'; result: AgenticToolResult } | null> => {
  const refused = financialBoundaryRefusal({ ...input, context })
  if (!refused) return null
  await recordFinancialBoundaryRefusal(prisma, context, actorContext, {
    layer: 'dispatch', reason: refused.reason, target: refused.target,
  })
  return {
    decision: 'deny',
    result: toolDeniedResult(input.toolName, input.args, { message: refused.message, reason: 'financial_boundary' }),
  }
}
