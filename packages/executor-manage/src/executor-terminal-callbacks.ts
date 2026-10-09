import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME, ExecutorMcpCallOwnerSchema, TERMINAL_SESSION_STOPPED_TOPIC,
} from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

import { decryptExecutorCommandJson } from './executor-command-codec.js'
import { executorCodingSessionOwnerKey } from './executor-coding-session-owner.js'

const LaunchSchema = z.object({
  args: z.object({ server: z.literal(EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME), tool: z.literal('session_start'),
    arguments: z.object({ agent: z.literal('terminal') }) }),
  owner: ExecutorMcpCallOwnerSchema,
  runId: z.string().uuid(),
})
const StartedSchema = z.object({ sessionId: z.string().uuid(), agent: z.literal('terminal').optional() })
const ResultSchema = z.object({ success: z.literal(true), isError: z.literal(false).optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })) })

/** Metadata only. Silence and missing inventory entries never imply a stopped process. */
export const enqueueTerminalSessionCallback = async (
  tx: Prisma.TransactionClient, executorId: string, sessionId: string,
): Promise<void> => {
  const key = { executorId_sessionId: { executorId, sessionId } }
  const watch = await tx.executorTerminalWatch.findUnique({ where: key })
  if (!watch || watch.deliveredAt) return
  const session = await tx.executorHostSession.findUnique({ where: key })
  if (!session || session.ownerKey !== watch.ownerKey || session.agent !== 'terminal'
    || !['closed', 'failed', 'interrupted'].includes(session.status)) return
  await enqueueQueueJob(tx, { topic: TERMINAL_SESSION_STOPPED_TOPIC,
    idempotencyKey: watch.id, payload: { watchId: watch.id } })
}

/** Register atomically with the receipt, even if the waiting worker has disappeared. */
export const registerTerminalSessionCallback = async (
  tx: Prisma.TransactionClient, secret: EncryptionKeyRingInput,
  command: { deliveryPayloadCiphertext: string | null; binding: { executorId: string; runId: string } },
  result: Record<string, unknown> | undefined,
): Promise<void> => {
  if (!command.deliveryPayloadCiphertext) return
  const launch = LaunchSchema.safeParse(decryptExecutorCommandJson(secret, command.deliveryPayloadCiphertext))
  const response = ResultSchema.safeParse(result)
  if (!launch.success || !response.success || launch.data.owner.contextId
    || launch.data.runId !== command.binding.runId) return // Ticket work owns its own wakes.
  const text = response.data.content.find((part) => part.type === 'text')?.text
  if (!text) return
  let body: unknown
  try { body = JSON.parse(text) } catch { return }
  const started = StartedSchema.safeParse(body)
  if (!started.success) return
  const run = await tx.run.findUnique({ where: { id: launch.data.runId }, select: { agentId: true } })
  if (run?.agentId !== launch.data.owner.agentId) return
  const executorId = command.binding.executorId
  const sessionId = started.data.sessionId
  await tx.executorTerminalWatch.createMany({ data: [{
    executorId, sessionId, ownerKey: executorCodingSessionOwnerKey(executorId, launch.data.owner),
    originRunId: launch.data.runId, actorUserId: launch.data.owner.actorUserId,
  }], skipDuplicates: true })
  // A short command may finish and report before its start receipt reaches us.
  await enqueueTerminalSessionCallback(tx, executorId, sessionId)
}
