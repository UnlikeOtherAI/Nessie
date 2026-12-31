import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import type { McpToolDefinition } from '../../mcp/tool-context.js'
import { emitAuditEvent } from '../audit.js'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string[] => typeof value === 'string' ? [value] : []

/** The tickets a tool says it made: `nessie_task_create` answers with one, a findings import with a list. */
const ticketsMade = (answer: Record<string, unknown>): string[] => [
  ...isRecord(answer.task) ? text(answer.task.id) : [],
  ...Array.isArray(answer.tickets) ? answer.tickets.flatMap((row) => isRecord(row) ? text(row.taskId) : []) : [],
]

/**
 * Runs a product's tool and records every change it asked for. Creating a ticket writes no audit entry
 * of its own, so without this one nothing would say that DeepTest made it rather than the person.
 * `emitAuditEvent` names the product.
 */
export const auditedProductRun = async (
  prisma: PrismaClient,
  input: {
    actorContext: AuthorizedActionContext
    args: Record<string, unknown>
    request: { ipAddress: string; userAgent?: string | undefined }
    tool: Pick<McpToolDefinition, 'effect' | 'name'>
  },
  run: () => Promise<unknown>,
): Promise<unknown> => {
  if (input.tool.effect === 'read') return run()
  const record = (outcome: 'success' | 'denied' | 'error', details: Record<string, unknown> = {}) =>
    emitAuditEvent(prisma, {
      action: 'product.tool_called',
      actorContext: input.actorContext,
      metadata: { ...details, ...(typeof input.args.projectId === 'string' ? { projectId: input.args.projectId } : {}) },
      outcome,
      resourceId: input.tool.name,
      resourceType: 'mcp_tool',
      ...input.request,
    })
  let answer: unknown
  try {
    answer = await run()
  } catch (error) {
    await record('error')
    throw error
  }
  if (isRecord(answer) && answer.error !== undefined) {
    await record('denied', { refusal: text(answer.code)[0] ?? null })
  } else {
    await record('success', { ticketIds: isRecord(answer) ? ticketsMade(answer) : [] })
  }
  return answer
}
