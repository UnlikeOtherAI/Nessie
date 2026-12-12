import { lockedDevPlacement, recordDevAdmission } from './dev-ticket-admission.js'
import { projectOwningTeamId } from '@nessie/db'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { DevPlatformSchema } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { reviewedCodingSessionsServer } from './executor-coding-session-owner.js'
import { parseCodingBridgeDocument } from './executor-coding-bridge-answer.js'
import { devMachineAdmission, devRunningCount, readDevHardware } from './dev-machine-state.js'

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const devSessionInputPaused = async (tx: Prisma.TransactionClient,
  executorId: string, sessionId: string, now: Date) => {
  const [state] = await tx.$queryRaw<Array<{ paused: boolean }>>`
    SELECT (e.dev_paused_at IS NOT NULL AND (e.dev_paused_until IS NULL OR e.dev_paused_until > ${now}))
        OR EXISTS (SELECT FROM operation_receipts p WHERE p.scope_kind = 'dev_session_pause'
          AND p.scope_id = e.id::text AND p.operation_key = ${sessionId}
          AND (p.expires_at IS NULL OR p.expires_at > ${now})) AS paused
    FROM executors e WHERE e.id = ${executorId}::uuid FOR SHARE OF e`
  return state?.paused === true
}

export const reserveDevStart = async (tx: Prisma.TransactionClient, encryption: EncryptionKeyRingInput,
  binding: { executorId: string; ticketWorkId: string | null; operationKey: string
    capabilityRevision: { descriptor: unknown } },
  commandId: string, payload: Record<string, unknown>, now: Date) => {
  const args = payload.args
  if (binding.operationKey !== 'mcp.call' || !record(args)
    || (args.tool !== 'session_start' && args.tool !== 'session_send')
    || args.server !== reviewedCodingSessionsServer(binding.capabilityRevision.descriptor)) return null
  const id = binding.executorId
  await tx.$queryRaw`SELECT id FROM executors WHERE id = ${id}::uuid FOR NO KEY UPDATE`
  if (args.tool === 'session_send') {
    const input = args.arguments
    return record(input) && typeof input.sessionId === 'string' && await devSessionInputPaused(tx, id, input.sessionId, now)
      ? 'work_paused' : null
  }
  const machine = await tx.executor.findUniqueOrThrow({ where: { id } })
  const ticket = binding.ticketWorkId && await tx.agentTicketWork.findUnique({ where: { id: binding.ticketWorkId },
    select: { taskId: true, organizationId: true, projectId: true } })
  if (binding.ticketWorkId) {
    if (!ticket || ticket.organizationId !== machine.organizationId) return 'no_access'
    const teamId = await projectOwningTeamId(tx, ticket.projectId)
    const scope = await executorInSelectedTeamWhere(tx, { organizationId: ticket.organizationId, teamId })
    if (!await tx.executor.count({ where: { id, AND: [scope] } })) return 'no_access'
  }
  const placement = ticket ? await lockedDevPlacement(tx, ticket.taskId) : null
  const hardware = readDevHardware(machine, encryption)
  const owns = !binding.ticketWorkId && record(payload.owner)
    && payload.owner.actorUserId === machine.pairingOwnerUserId
  const count = await devRunningCount(tx, id, commandId)
  const result = devMachineAdmission(machine, hardware, 'sessions', count, owns, now,
    placement?.platform ? DevPlatformSchema.parse(placement.platform) : null, placement?.pinnedMachineId)
  if (ticket) await recordDevAdmission(tx, ticket.taskId, result.reason)
  if (result.reason) return result.reason
  await tx.$executeRaw`INSERT INTO operation_receipts (scope_kind, scope_id, operation_key, created_at, updated_at)
    VALUES ('dev_session_slot', ${id}, ${commandId}, now(), now())
    ON CONFLICT (scope_kind, scope_id, operation_key) DO NOTHING`
  return null
}

export const retireIndexedDevSlots = async (tx: Prisma.TransactionClient, executorId: string) =>
  tx.$executeRaw`DELETE FROM operation_receipts s USING executor_host_sessions h
    WHERE s.scope_kind = 'dev_session_slot' AND s.scope_id = ${executorId}
      AND h.executor_id = ${executorId}::uuid AND h.session_id::text = s.input_hash`

export const reconcileDevStart = async (tx: Prisma.TransactionClient, executorId: string, commandId: string,
  result: Record<string, unknown>) => {
  const answer = parseCodingBridgeDocument(result)
  if (answer.kind === 'answer' && typeof answer.body.sessionId === 'string') {
    const updated = await tx.$executeRaw`UPDATE operation_receipts SET input_hash = ${answer.body.sessionId}, updated_at = now()
      WHERE scope_kind = 'dev_session_slot' AND scope_id = ${executorId} AND operation_key = ${commandId}`
    if (updated) await retireIndexedDevSlots(tx, executorId)
  } else if (result.requiresReconciliation !== true && (answer.kind === 'bridge_error' || result.success === false)) {
    await tx.$executeRaw`DELETE FROM operation_receipts
      WHERE scope_kind = 'dev_session_slot' AND scope_id = ${executorId} AND operation_key = ${commandId}`
  }
}
