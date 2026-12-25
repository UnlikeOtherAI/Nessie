import { nativeResultCurrent, nativeWriter, observeNativeWriter, releaseClosedNativeWriters } from './dev-ticket-writer.js'
import { lockedDevPlacement, recordDevAdmission } from './dev-ticket-admission.js'
import { projectOwningTeamId } from '@nessie/db'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { z } from 'zod'
import { DevPlatformSchema, ExecutorStandaloneT3AuthoritySchema } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { reviewedCodingSessionsServer } from './executor-coding-session-owner.js'
import { parseCodingBridgeDocument } from './executor-coding-bridge-answer.js'
import { requestExecutorMonitor } from './executor-monitor.js'
import { devHostTelemetry, devMachineAdmission, devRunningCount, readDevHardware, standaloneT3Admission,
  standaloneT3Bridge } from './dev-machine-state.js'

const directArgs = z.object({ requestKey: z.string().uuid().transform(key => key.toLowerCase()) })
const directPreflightRefusals = new Set(['invalid_arguments', 'invalid_model_option', 't3_catalog_unavailable',
  't3_cli_unsupported_shim', 't3_preflight_refused'])

/** A complete signed sample accounts for ambiguous launches, independent of monitor storage. */
export async function retireT3DevSlots(tx: Prisma.TransactionClient, executorId: string,
  observedAt: Date | null, ids: string[] | null, now: Date) {
  const settledBefore = observedAt ? new Date(+observedAt - 90_000) : null
  return tx.$executeRaw`DELETE FROM dev_session_slots s USING executor_commands c
    WHERE s.executor_id = ${executorId}::uuid AND c.id = s.command_id AND (
      (s.session_id = 't3-retry' AND c.payload_expires_at < ${now})
      OR (s.session_id LIKE 't3:%' AND substring(s.session_id FROM 4) = ANY(${ids ?? []}::text[]))
      OR (${settledBefore}::timestamptz IS NOT NULL AND (
        ((s.session_id LIKE 't3:%' OR s.session_id = 't3-accepted') AND c.acknowledged_at < ${settledBefore})
        OR (s.session_id = 't3-pending' AND c.payload_expires_at < ${settledBefore}
          AND (c.acknowledged_at IS NULL OR c.acknowledged_at < ${settledBefore}))
      ))
    )`
}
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
  commandId: string, payload: Record<string, unknown>, now: Date, bindingOwnerUserId?: string) => {
  const args = payload.args
  if (binding.operationKey !== 'mcp.call' || !record(args)) return null
  const localT3 = args.server === 't3-code'
  const direct = localT3 && args.tool === 't3_thread_start'
  const directSend = localT3 && args.tool === 't3_thread_send'
  const native = (args.tool === 'session_start' || args.tool === 'session_send')
    && args.server === reviewedCodingSessionsServer(binding.capabilityRevision.descriptor)
  if (!direct && !directSend && !native) return null
  // The already verified MCP binding only admits the private Computer's pairing
  // owner for the local T3 bridge. Ticket runs keep their existing writer path.
  if (direct && binding.ticketWorkId) return 'ticket_writer_reserved'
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
  if ((direct || directSend) && (machine.scopeKind !== 'private' || !bindingOwnerUserId
    || machine.pairingOwnerUserId !== bindingOwnerUserId)) return 'no_access'
  if (directSend) return machine.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now)
    ? 'work_paused' : null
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
  const owns = direct || !binding.ticketWorkId && record(payload.owner)
    && payload.owner.actorUserId === machine.pairingOwnerUserId
  const telemetry = devHostTelemetry(machine, hardware, now)
  const target = direct && directArgs.safeParse(args.arguments).data
  const authority = direct && ExecutorStandaloneT3AuthoritySchema.safeParse(payload.standaloneT3Authority).data
  const route = target && authority ? { teamId: authority.teamId, requestKey: target.requestKey } : null
  const launchKey = route ? route.teamId + ':' + route.requestKey : null
  if (direct) {
    if (!route) return 't3_project_access_required'
    const prior = await tx.devT3LaunchRoute.findUnique({ where: { teamId_requestKey: route } })
    if (prior && prior.executorId !== id) return 't3_launch_wrong_computer'
    if (prior && prior.commandId !== commandId) {
      const bridge = standaloneT3Bridge(machine, now, authority ? authority.baseRef : undefined)
      if (bridge) return bridge
      if (machine.ownerPausedAt || machine.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now)) {
        return 'work_paused'
      }
      await tx.$executeRaw`INSERT INTO dev_session_slots (executor_id, command_id, session_id, launch_key)
        VALUES (${id}::uuid, ${commandId}::uuid, 't3-retry', ${launchKey}) ON CONFLICT (command_id) DO NOTHING`
      return null
    }
  }
  const count = await devRunningCount(tx, id, commandId, undefined, telemetry)
  const result = devMachineAdmission(machine, hardware, 'sessions', count, owns, now,
    placement?.platform ? DevPlatformSchema.parse(placement.platform) : null, placement?.pinnedMachineId)
  if (ticket) await recordDevAdmission(tx, ticket.taskId, result.reason)
  if (result.reason) return result.reason
  if (direct) {
    // The Computer sends load only when asked. Ask before the check, so a start refused for a missing
    // reading passes on retry, and an accepted one is observed.
    await requestExecutorMonitor(tx, [id], now, 180_000)
    const standalone = standaloneT3Admission(machine, hardware, count, owns, now,
      authority ? authority.baseRef : undefined)
    if (!standalone.available) return standalone.reason ?? 't3_capacity_unknown'
    if (route) {
      await tx.devT3LaunchRoute.createMany({ data: { ...route, executorId: id, commandId }, skipDuplicates: true })
      const claimed = await tx.devT3LaunchRoute.findUnique({ where: { teamId_requestKey: route } })
      if (claimed?.commandId !== commandId) return 't3_launch_wrong_computer'
    }
  }
  if (binding.ticketWorkId && !await nativeWriter(tx, binding.ticketWorkId, id, commandId, args.arguments)) {
    return 'ticket_writer_reserved'
  }
  await tx.$executeRaw`INSERT INTO dev_session_slots (executor_id, command_id, session_id, launch_key)
    VALUES (${id}::uuid, ${commandId}::uuid, ${direct ? 't3-pending' : null}, ${launchKey})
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
  const slot = await tx.devSessionSlot.findUnique({ where: { commandId },
    select: { sessionId: true, launchKey: true } })
  if (slot?.sessionId === 't3-retry') {
    if (slot.launchKey && answer.kind === 'answer' && typeof answer.body.threadId === 'string'
      && answer.body.threadId.length > 0 && answer.body.threadId.length <= 200) {
      await tx.devSessionSlot.updateMany({ where: { executorId, launchKey: slot.launchKey, sessionId: 't3-pending' },
        data: { sessionId: 't3:' + answer.body.threadId } })
    }
    await tx.devSessionSlot.deleteMany({ where: { commandId, sessionId: 't3-retry' } })
    return
  }
  if (slot?.sessionId === 't3-pending') {
    if (answer.kind === 'answer' && typeof answer.body.threadId === 'string' && answer.body.threadId.length <= 200) {
      await tx.devSessionSlot.update({ where: { commandId }, data: { sessionId: 't3:' + answer.body.threadId } })
    } else if (answer.kind === 'bridge_error' && (answer.beforeSpawn || directPreflightRefusals.has(answer.code))
      || result.startPhase === 'refused_before_spawn') {
      await tx.devSessionSlot.delete({ where: { commandId } })
      await tx.devT3LaunchRoute.deleteMany({ where: { commandId } })
    }
    return
  }
  if (answer.kind === 'answer' && typeof answer.body.sessionId === 'string') {
    const updated = await tx.$executeRaw`UPDATE dev_session_slots SET session_id = ${answer.body.sessionId}
      WHERE command_id = ${commandId}::uuid`
    if (updated) {
      await observeNativeWriter(tx, executorId, commandId, answer.body)
      await retireIndexedDevSlots(tx, executorId)
    }
  } else if (result.requiresReconciliation !== true && (answer.kind === 'bridge_error' || result.success === false)) {
    if (answer.kind === 'bridge_error' && definitiveStartRefusal(answer.code, answer.beforeSpawn)) {
      await tx.$executeRaw`UPDATE dev_ticket_writers SET released_at = now()
        WHERE source = 'native' AND id = ${commandId}::uuid AND session_id IS NULL`
    }
    await tx.$executeRaw`DELETE FROM dev_session_slots WHERE command_id = ${commandId}::uuid`
  }
}
