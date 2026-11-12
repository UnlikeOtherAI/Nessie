import { Prisma, type PrismaClient } from '@prisma/client'
import type { RecordedToolResult } from '../loop-resume.js'

export const TOOL_EFFECT_STATES = {
  completed: 'completed', dispatched: 'dispatched', failed: 'failed', interrupted: 'interrupted',
} as const
export type EffectRow = {
  result: Prisma.JsonValue | null; state: string; toolName: string; operationIdentity: string | null
}

/** Commit before transport: INSERT ON CONFLICT gives this execution exclusive dispatch ownership. */
export const claimDispatch = async (prisma: PrismaClient, runId: string, toolCallId: string, toolName: string,
  argumentsHash: string | null, operationIdentity: string): Promise<boolean> => {
  const { count } = await prisma.runToolEffect.createMany({ data: [{ runId, toolCallId, toolName, operationIdentity,
    state: TOOL_EFFECT_STATES.dispatched, ...(argumentsHash ? { argumentsHash } : {}) }], skipDuplicates: true })
  return count > 0
}
export const settleDispatch = async (prisma: PrismaClient, runId: string, toolCallId: string,
  settled: { result: RecordedToolResult | null; state: string }): Promise<void> => {
  await prisma.runToolEffect.updateMany({ data: {
    ...(settled.result ? { result: settled.result as unknown as Prisma.InputJsonValue } : {}),
    settledAt: new Date(), state: settled.state,
  }, where: { runId, state: TOOL_EFFECT_STATES.dispatched, toolCallId } })
}
export const loadEffect = (prisma: PrismaClient, runId: string, toolCallId: string): Promise<EffectRow | null> =>
  prisma.runToolEffect.findUnique({ select: { result: true, state: true, toolName: true, operationIdentity: true },
    where: { runId_toolCallId: { runId, toolCallId } } })
