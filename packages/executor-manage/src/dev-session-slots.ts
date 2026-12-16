import { nativeResultCurrent, nativeWriter, observeNativeWriter, releaseClosedNativeWriters } from './dev-ticket-writer.js'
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
        OR EXISTS (SELECT FROM dev_session_pauses p WHERE p.executor_id = e.id AND p.session_id::text = ${sessionId}
          AND (p.until IS NULL OR p.until > ${now})) AS paused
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
    if (binding.ticketWorkId && (!record(input) || typeof input.sessionId !== 'string'
      || !await nativeResultCurrent(tx, binding.ticketWorkId, id, commandId, 'session_send', input.sessionId))) {
      return 'ticket_writer_reserved'
    }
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
  if (binding.ticketWorkId && !await nativeWriter(tx, binding.ticketWorkId, id, commandId, args.arguments)) {
    return 'ticket_writer_reserved'
  }
  await tx.$executeRaw`INSERT INTO dev_session_slots (executor_id, command_id) VALUES (${id}::uuid, ${commandId}::uuid)
    ON CONFLICT (command_id) DO NOTHING`
  return null
}

export const retireIndexedDevSlots = async (tx: Prisma.TransactionClient, executorId: string) => {
  await releaseClosedNativeWriters(tx, executorId)
  return tx.$executeRaw`DELETE FROM dev_session_slots s USING executor_host_sessions h
    WHERE s.executor_id = ${executorId}::uuid AND h.executor_id = s.executor_id AND h.session_id::text = s.session_id`
}

// These bridge errors occur before spawn. Unknown outcome, timeout and
// untyped failures cannot prove that a host did not accept the request.
export const definitiveStartRefusal = (code: string, beforeSpawn = false) =>
  beforeSpawn && ['coding_session_call_refused', 'EXECUTOR_CODING_SESSION_CALL_REFUSED'].includes(code)
  || new Set([
  'coding_session_quota_exceeded', 'coding_session_config_changed',
  'coding_session_model_unavailable', 'coding_session_invalid_arguments', 'coding_session_connection_unavailable',
  'coding_session_authority_unavailable', 'coding_session_action_unavailable', 'coding_session_unknown_tool',
]).has(code)

export const reconcileDevStart = async (tx: Prisma.TransactionClient, executorId: string, commandId: string,
  result: Record<string, unknown>) => {
  const answer = parseCodingBridgeDocument(result)
  if (answer.kind === 'answer' && typeof answer.body.sessionId === 'string') {
    const updated = await tx.$executeRaw`UPDATE dev_session_slots SET session_id = ${answer.body.sessionId}
      WHERE command_id = ${commandId}::uuid`
    if (updated) {
      await observeNativeWriter(tx, executorId, commandId, answer.body)
      await retireIndexedDevSlots(tx, executorId)
    }
  } else if (result.requiresReconciliation !== true && (answer.kind === 'bridge_error' || result.success === false)) {
    if (answer.kind === 'bridge_error' && definitiveStartRefusal(answer.code, answer.beforeSpawn)) {
      await tx.$executeRaw`UPDATE dev_ticket_writers SET released_at = now() WHERE source = 'native'
        AND id = ${commandId}::uuid AND session_id IS NULL`
    }
    await tx.$executeRaw`DELETE FROM dev_session_slots WHERE command_id = ${commandId}::uuid`
  }
}
