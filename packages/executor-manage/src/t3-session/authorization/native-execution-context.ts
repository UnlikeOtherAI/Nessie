import { Prisma } from '@prisma/client'
import { T3ExecutionAdmissionSchema } from '@nessie/schemas/t3-session'
import { consumeT3OperationSource, type T3OperationAdmission } from './operation-admission.js'
import { resolveT3ExecutionGraphTargets } from './native-execution-graph.js'
import { captureT3ExecutionOperation } from './native-execution-inspection.js'
import type { T3CredentialDb } from './credential-store.js'
import { executionDigest, executionRefused } from './native-execution-crypto.js'

/** Current normal admission plus the actual protected first-command relay. */
export const consumeT3NativeExecutionContext = async (tx: T3CredentialDb, admission: T3OperationAdmission) => {
  const source = await consumeT3OperationSource(tx, admission), request = admission.request
  if (request.kind !== 'request' || request.method !== 'orchestration.launchThread'
    || admission.purpose !== 'command' || !admission.initiation || !admission.provenance || !request.commandId) {
    return executionRefused()
  }
  const context = await resolveT3ExecutionGraphTargets(tx, source, { ...admission, request })
  const relay = await tx.executorT3Relay.findUnique({ where: { executorId_environmentId_correlationId: {
    executorId: request.executorId, environmentId: request.environmentId, correlationId: request.correlationId,
  } } })
  if (!relay || !relay.requestCiphertext || relay.expiresAt.getTime() <= Date.now()
    || !['queued', 'offered', 'responding'].includes(relay.state)
    || relay.connectionEpoch.toString() !== request.connectionEpoch
    || relay.runtimeGeneration !== request.runtimeGeneration
    || relay.commandId !== request.commandId || relay.requestDigest !== context.binding.relayHmac
    || relay.fingerprintKeyVersion !== context.inspection.fingerprintKeyVersion
    || executionDigest(relay.authorityReference) !== executionDigest(captureT3ExecutionOperation(admission))) {
    return executionRefused()
  }
  return { ...context, source, relay, request, expiresAt: new Date(Math.min(Date.parse(admission.deadline),
    context.row.expiresAt.getTime(), relay.expiresAt.getTime(), context.issuer.expiresAt.getTime())) }
}

export type T3NativeExecutionContext = Awaited<ReturnType<typeof consumeT3NativeExecutionContext>>

export const lockT3NativeReservation = async (
  tx: T3CredentialDb, context: T3NativeExecutionContext, reservationId: string,
) => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_t3_execution_reservations
    WHERE id = ${reservationId} FOR UPDATE`)
  const row = await tx.executorT3ExecutionReservation.findUnique({ where: { id: reservationId } })
  if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now() || row.graphId !== context.row.id
    || row.executorId !== context.request.executorId || row.environmentId !== context.request.environmentId
    || row.correlationId !== context.request.correlationId
    || executionDigest(row.binding) !== executionDigest(context.binding)) return executionRefused()
  const reserve = T3ExecutionAdmissionSchema.parse(JSON.parse(row.reservePayload))
  if (reserve.phase !== 'reserve' || reserve.reservationId !== row.id || reserve.issuerKeyId !== context.issuer.keyId
    || executionDigest(reserve.binding) !== executionDigest(context.binding)
    || reserve.releaseDigest !== context.graph.custody.releaseDigest) return executionRefused()
  return { row, reserve }
}
