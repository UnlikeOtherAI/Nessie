import { createHash } from 'node:crypto'
import type { ExecutorT3Relay } from '@prisma/client'
import { decodeExecutorT3LaneReply, isRetainedT3LaneOperation, T3_FINITE_FRAGMENT_LIMITS }
  from '@nessie/schemas/t3-session'
import { decryptExecutorCommandJson } from '../../executor-command-codec.js'
import { lockExecutorConnection, requireDaemonExecutor } from '../../executor-daemon-proof.js'
import { lockT3BrokerAuthorities } from './authority.js'
import { relayOperation, t3RelayKey, type T3BrokerDeps } from './exchange.js'
import { readT3FiniteTransfer } from './fragment-store.js'
import { requireT3LaneCorrelation } from './lane-codec.js'
import { resolveT3BrokerRouting } from './routing.js'
import { requireT3 } from './validation.js'

/** Complete bytes must match the transfer admitted by the signed machine lane.
 * No partial object, transport fragment or caller-created result is projected.
 */
export async function projectT3ReassembledReply(deps: T3BrokerDeps, identity: ExecutorT3Relay, bytes: Buffer) {
  requireT3(bytes.length > 0 && bytes.length <= T3_FINITE_FRAGMENT_LIMITS.totalBytes, 'T3_FRAGMENT_CAPACITY')
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  const reply = decodeExecutorT3LaneReply(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  const request = relayOperation(deps, identity)
  requireT3(isRetainedT3LaneOperation(request) && reply.kind !== 'stream', 'T3_FRAGMENT_OPERATION_UNBOUND')
  requireT3LaneCorrelation(request, reply)
  const authority = await deps.authorization.restore(request, identity.authorityReference)
  return deps.prisma.$transaction(async tx => {
    await lockT3BrokerAuthorities(tx, [authority])
    await lockExecutorConnection(tx, identity.executorId)
    await authority.consume(tx)
    const executor = await requireDaemonExecutor(tx, identity.executorId)
    const routing = await resolveT3BrokerRouting(tx, request)
    const row = await tx.executorT3Relay.findUniqueOrThrow({ where: t3RelayKey(identity) })
    requireT3(row.readerId === identity.readerId && executor.status === 'online'
      && executor.activeConnectionEpoch === row.connectionEpoch && routing.runtimeGeneration === row.runtimeGeneration
      && row.expiresAt > new Date() && row.state === 'responding' && row.final
      && !row.stream && !row.commandId && row.requestCiphertext && row.responseCiphertext, 'T3_LANE_CLOSED')
    const transfer = readT3FiniteTransfer(decryptExecutorCommandJson(deps.encryptionKeyRing, row.requestCiphertext))
    requireT3(transfer && transfer.digest === digest && transfer.totalBytes === bytes.length
      && transfer.nextIndex === transfer.count && row.responseOrdinal === transfer.count - 1
      && row.acknowledgedOrdinal === row.responseOrdinal - 1, 'T3_FRAGMENT_DIGEST')
    const projected = await authority.project(reply, tx)
    requireT3LaneCorrelation(request, projected)
    await authority.consume(tx)
    return projected
  })
}
