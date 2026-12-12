import { executorCodingSessionOwnerKey, OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import type { AuthorizedActionContext, DevPauseBody } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { assertExecutorCommandBindingCurrent } from './executor-command-fence.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

export const changeAgentSessionPause = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { agentId: string; runId: string; executorId: string; sessionId: string }, pause: DevPauseBody | null) =>
  prisma.$transaction(async tx => {
    const { agentId, runId, executorId, sessionId } = input
    const binding = await tx.executorBinding.findFirst({ where: { executorId, runId, run: { agentId },
      operationKey: 'mcp.call', executor: { organizationId: actor.tenant.organizationId,
        AND: [await executorInSelectedTeamWhere(tx, actor.tenant)] } }, select: { id: true } })
    if (!binding) return false
    const authority = await assertExecutorCommandBindingCurrent(tx, binding.id, { actorContext: actor })
    if (authority.owner.agentId !== agentId || authority.executorId !== executorId
      || authority.runId !== runId) return false
    await tx.$queryRaw`SELECT id FROM executors WHERE id = ${executorId}::uuid FOR NO KEY UPDATE`
    const target = { executorId, sessionId }
    const session = await tx.executorHostSession.findUnique({ where: { executorId_sessionId: target } })
    if (session?.ownerKey !== executorCodingSessionOwnerKey(executorId, authority.owner)) return false
    if (pause) {
      const until = pause.until ? new Date(pause.until) : null
      if (until && until <= new Date()) return false
      const key = { scopeKind: OPERATION_RECEIPT_SCOPE.DEV_SESSION_PAUSE, scopeId: executorId, operationKey: sessionId }
      await tx.operationReceipt.upsert({
        where: { scopeKind_scopeId_operationKey: key },
        create: { ...key, expiresAt: until, payload: { agentId } },
        update: { expiresAt: until, payload: { agentId } },
      })
    } else {
      const existing = await tx.operationReceipt.findUnique({
        where: { scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.DEV_SESSION_PAUSE, scopeId: executorId, operationKey: sessionId,
        } },
        select: { payload: true },
      })
      if (existing && (existing.payload as { agentId?: string } | null)?.agentId === agentId) {
        await tx.operationReceipt.delete({
          where: { scopeKind_scopeId_operationKey: {
            scopeKind: OPERATION_RECEIPT_SCOPE.DEV_SESSION_PAUSE, scopeId: executorId, operationKey: sessionId,
          } },
        })
      }
    }
    return true
  })
