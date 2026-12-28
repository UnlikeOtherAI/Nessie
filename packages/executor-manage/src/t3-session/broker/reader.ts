import type { ExecutorT3Relay } from '@prisma/client'
import { decodeExecutorT3LaneReply, T3_LANE_LIMITS } from '@nessie/schemas/t3-session'
import { decryptExecutorCommandJson } from '../../executor-command-codec.js'
import { lockExecutorConnection, requireDaemonExecutor } from '../../executor-daemon-proof.js'
import { requireT3 } from './validation.js'
import { relayOperation, t3RelayKey, type T3BrokerDeps } from './exchange.js'
import { requireT3LaneCorrelation } from './lane-codec.js'
import { resolveT3OperationRouting } from './routing.js'
import { eraseT3Attempt, retireT3Relay } from './retire.js'
import { lockT3BrokerAuthorities } from './authority.js'
import { readT3FiniteTransfer, requireT3SameFiniteTransfer, validateT3FiniteFragment } from './fragment-store.js'

export async function readT3RelayFrame(deps: T3BrokerDeps, identity: ExecutorT3Relay) {
  const request = relayOperation(deps, identity)
  const authority = await deps.authorization.restore(request, identity.authorityReference)
  return deps.prisma.$transaction(async tx => {
    await lockT3BrokerAuthorities(tx, [authority])
    await lockExecutorConnection(tx, identity.executorId)
    await authority.consume(tx)
    const routing = await resolveT3OperationRouting(tx, request)
    requireT3(routing.runtimeGeneration === request.runtimeGeneration, 'T3_DELIVERY_FENCED')
    const executor = await requireDaemonExecutor(tx, identity.executorId)
    const row = await tx.executorT3Relay.findUniqueOrThrow({ where: t3RelayKey(identity) })
    requireT3(executor.status === 'online' && executor.activeConnectionEpoch === row.connectionEpoch
      && executor.lastSeenAt && executor.lastSeenAt.getTime() > Date.now() - T3_LANE_LIMITS.leaseMs
      && row.expiresAt > new Date() && ['queued', 'offered', 'responding'].includes(row.state), 'T3_LANE_CLOSED')
    // Finite retained reads never renew their original admission/catalog lease.
    // Polling is demand, not authority to prolong an expired descriptor.
    if (!row.responseCiphertext) return null
    const response = decryptExecutorCommandJson(deps.encryptionKeyRing, row.responseCiphertext)
    if (response.fragment !== undefined) {
      requireT3(response.reply === null && response.final === row.final && !row.stream && !row.commandId
        && row.requestCiphertext, 'T3_FRAGMENT_OPERATION_UNBOUND')
      const { fragment } = validateT3FiniteFragment(response.fragment, row.responseOrdinal, row.final)
      const transfer = readT3FiniteTransfer(decryptExecutorCommandJson(deps.encryptionKeyRing, row.requestCiphertext))
      requireT3(transfer && transfer.nextIndex === fragment.index + 1, 'T3_FRAGMENT_ORDINAL')
      requireT3SameFiniteTransfer(transfer, fragment)
      await authority.consume(tx)
      return { reply: null, fragment, ordinal: row.responseOrdinal, final: row.final }
    }
    const reply = response.reply === null ? null : decodeExecutorT3LaneReply(response.reply)
    if (reply) requireT3LaneCorrelation(request, reply)
    requireT3(response.final === row.final, 'T3_LANE_CORRELATION')
    const projected = reply ? await authority.project(reply, tx) : null
    if (projected) requireT3LaneCorrelation(request, projected)
    await authority.consume(tx)
    return { reply: projected, fragment: undefined, ordinal: row.responseOrdinal, final: row.final }
  })
}

export async function acknowledgeT3RelayFrame(deps: T3BrokerDeps, identity: ExecutorT3Relay, ordinal: number,
  retainFinalLaunch = false) {
  await deps.prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, identity.executorId)
    const row = await tx.executorT3Relay.findUniqueOrThrow({ where: t3RelayKey(identity) })
    requireT3(row.readerId === identity.readerId && row.responseOrdinal === ordinal, 'T3_LANE_CORRELATION')
    if (row.acknowledgedOrdinal === ordinal) return
    requireT3(row.state === 'responding', 'T3_LANE_CLOSED')
    const retain = retainFinalLaunch && row.final && row.commandId && row.responseCiphertext
    await tx.executorT3Relay.update({ where: t3RelayKey(row), data: { acknowledgedOrdinal: ordinal,
      ...(retain ? {} : { responseCiphertext: null, responseBytes: 0 }),
      ...(row.final ? { state: 'complete', ...(retain ? {} : { requestCiphertext: null }) } : {}),
    } })
    if (row.final) await eraseT3Attempt(tx, row)
  })
}

export async function cancelT3Relay(deps: T3BrokerDeps, identity: ExecutorT3Relay, retainFinalLaunch = false) {
  await deps.prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, identity.executorId)
    const row = await tx.executorT3Relay.findUnique({ where: t3RelayKey(identity) })
    if (!row || row.readerId !== identity.readerId || ['complete', 'cancelled', 'expired'].includes(row.state)) return
    if (retainFinalLaunch && row.state === 'responding' && row.commandId && row.final && row.responseCiphertext) {
      await tx.executorT3Relay.update({ where: t3RelayKey(row), data: { state: 'complete',
        acknowledgedOrdinal: row.responseOrdinal } })
      await eraseT3Attempt(tx, row)
      return
    }
    await retireT3Relay(tx, row)
  })
}

/** A gateway can close while its consumer is paused on a yielded frame. Erase
 * demand without waiting for that consumer to resume the async generator.
 */
export async function cancelT3Reader(deps: T3BrokerDeps, readerId: string) {
  const rows = await deps.prisma.executorT3Relay.findMany({ where: { readerId,
    state: { in: ['queued', 'offered', 'responding'] } }, take: T3_LANE_LIMITS.active })
  for (const row of rows) await cancelT3Relay(deps, row)
}
