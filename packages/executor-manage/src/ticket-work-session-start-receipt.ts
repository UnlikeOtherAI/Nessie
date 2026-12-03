import type { Prisma } from '@prisma/client'
import { executorCodingSessionOwnerKey } from '@nessie/db'
import { recordTicketWorkSessionStart } from './ticket-work-session-start.js'

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))

/** A dispatched local start can outlive its waiting run. Use the sealed command's namespace for cleanup. */
export const reconcileLocalTicketStartReceipt = async (tx: Prisma.TransactionClient, input: {
  executorId: string; workId: string; ownerKey: string | null; server: string | null
  payload: Record<string, unknown>; result: Record<string, unknown>
}): Promise<void> => {
  const { args, owner } = input.payload
  if (!record(args) || !input.server || args.server !== input.server || args.tool !== 'session_start'
    || !record(owner) || typeof owner.agentId !== 'string' || typeof owner.actorUserId !== 'string'
    || typeof owner.contextId !== 'string' || !owner.contextId) return
  const namespace = { actorUserId: owner.actorUserId, agentId: owner.agentId, contextId: owner.contextId }
  if (executorCodingSessionOwnerKey(input.executorId, namespace) !== input.ownerKey) return
  const first = Array.isArray(input.result.content) && input.result.content[0]
  if (!record(first) || first.type !== 'text' || typeof first.text !== 'string') return
  let body: unknown
  try { body = JSON.parse(first.text) } catch { return }
  if (!record(body) || typeof body.sessionId !== 'string'
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(body.sessionId)) return
  await recordTicketWorkSessionStart(tx, {
    ...namespace, executorId: input.executorId, sessionId: body.sessionId, workId: input.workId,
    ...(typeof body.totalCostUsd === 'number' ? { totalCostUsd: body.totalCostUsd } : {}),
  }, { onlyAfterTeardown: true })
}
