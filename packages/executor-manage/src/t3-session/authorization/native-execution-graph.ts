import { Prisma } from '@prisma/client'
import { T3ExecutionGraphPayloadSchema, T3ExecutionIssuerDescriptorSchema,
  T3ExecutionReceiptSchema, T3_EXECUTION_GRAPH_DOMAIN,
  type ExecutorT3Request } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationAdmission, T3OperationReference } from './operation-admission.js'
import type { T3OperationSourceAccess } from './operation-source.js'
import { consumeT3NativeExecutionInspection,
  consumeT3ExecutionInspectionContext } from './native-execution-inspection.js'
import { requireT3ExecutionIssuer } from './native-execution-owner.js'
import { executionDigest, executionBytesDigest, executionRefused,
  verifyExecutionReceipt } from './native-execution-crypto.js'

/** Consume enrolled-service evidence for the exact non-executing challenge.
 * The protected service verifies the held source/settings resource and registered
 * original graph; no daemon-supplied alias or callback can supply that signature.
 */
export const consumeT3NativeExecutionGraph = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, raw: unknown,
) => {
  const inspection = await tx.executorT3ExecutionInspection.findUnique({ where: {
    executorId_environmentId_correlationId: { executorId: admission.request.executorId,
      environmentId: admission.request.environmentId, correlationId: admission.request.correlationId },
  } })
  if (!inspection) return executionRefused()
  const accepted = await tx.executorT3ExecutionGraph.findUnique({ where: { inspectionId: inspection.id } })
  if (accepted) {
    const current = await consumeT3ExecutionInspectionContext(tx, admission)
    const bound = await resolveT3ExecutionGraphTargets(tx, current.source, { ...admission, request: current.request })
    const receipt = verifyExecutionReceipt(bound.issuer.publicKey, bound.issuer.keyId, T3_EXECUTION_GRAPH_DOMAIN, raw)
    if (executionDigest(bound.row.receipt) !== executionDigest(receipt)) return executionRefused()
    return { graphId: bound.row.id, expiresAt: bound.row.expiresAt.toISOString() }
  }
  const context = await consumeT3NativeExecutionInspection(tx, admission, inspection.id)
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId, T3_EXECUTION_GRAPH_DOMAIN, raw)
  const graph = T3ExecutionGraphPayloadSchema.parse(JSON.parse(receipt.payload))
  const challenge = context.challenge, binding = graph.binding, now = Date.now()
  const descriptor = T3ExecutionIssuerDescriptorSchema.parse(context.issuer.descriptor)
  if (graph.nonce !== challenge.nonce || graph.sourceRevision !== challenge.sourceRevision
    || graph.issuedAtMs < challenge.issuedAtMs || graph.issuedAtMs > now || graph.expiresAtMs <= now
    || graph.expiresAtMs <= graph.issuedAtMs || graph.expiresAtMs - graph.issuedAtMs > 5000
    || executionDigest(graph.custody) !== executionDigest(descriptor.custody)
    || executionDigest(graph.targets) !== executionDigest(admission.targets)) return executionRefused()
  for (const key of ['executorId', 'environmentId', 'connectionEpoch', 'runtimeGeneration', 'correlationId',
    'commandId', 'requestSha256', 'relayHmac', 'actorReference', 'initiationReference',
    'sourceRootKey', 'sourceGeneration'] as const) {
    if (binding[key] !== challenge[key]) return executionRefused()
  }
  if (context.request.input.threadId && binding.threadId !== context.request.input.threadId) return executionRefused()
  const id = executionBytesDigest(receipt.payload).slice(7)
  const existing = await tx.executorT3ExecutionGraph.findUnique({ where: { inspectionId: inspection.id } })
  if (existing) {
    if (existing.id !== id || executionDigest(existing.receipt) !== executionDigest(receipt)
      || existing.revokedAt || existing.expiresAt.getTime() <= now) return executionRefused()
    return { graphId: existing.id, expiresAt: existing.expiresAt.toISOString() }
  }
  // Evidence acceptance freshness differs from its parent operation lifetime.
  // Every later phase reconsumes source, actor, enrollment and current custody.
  const expiresAt = new Date(Math.min(Date.parse(admission.deadline), context.issuer.expiresAt.getTime(),
    Date.parse(context.scope.sourceGrant.expiresAt)))
  await tx.executorT3ExecutionGraph.create({ data: { id, issuerId: context.issuer.id, inspectionId: inspection.id,
    executorId: binding.executorId, environmentId: binding.environmentId, correlationId: binding.correlationId,
    requestSha256: binding.requestSha256, sourceRootKey: binding.sourceRootKey,
    sourceGeneration: binding.sourceGeneration,
    receipt, payload: graph, createdAt: new Date(now), expiresAt,
  } })
  return { graphId: id, expiresAt: expiresAt.toISOString() }
}

export type T3ExecutionOperationBinding = {
  request: ExecutorT3Request; requestDigest: string; reference: T3OperationReference
  initiation: T3OperationAdmission['initiation']; targets: T3OperationAdmission['targets']
}

/** Internal normal-admission target resolver. Its input is not a grant: the
 * caller already consumed real environment scopes; phase issuers consume the
 * sealed normal operation again and never accept this result from a caller.
 */
export const resolveT3ExecutionGraphTargets = async (
  tx: T3CredentialDb, source: T3OperationSourceAccess, operation: T3ExecutionOperationBinding,
) => {
  const request = operation.request, scope = source.admissions[0]
  if (request.method !== 'orchestration.launchThread' || !request.commandId || !operation.initiation
    || source.admissions.length !== 1 || !scope || scope.purpose !== 'command'
    || scope.scope.kind !== 'environment') return executionRefused()
  const inspection = await tx.executorT3ExecutionInspection.findUnique({ where: {
    executorId_environmentId_correlationId: { executorId: request.executorId,
      environmentId: request.environmentId, correlationId: request.correlationId },
  } })
  if (!inspection || inspection.revokedAt
    || executionDigest(inspection.authorityReference) !== executionDigest({ version: 1,
      credential: operation.reference, initiation: operation.initiation })) return executionRefused()
  const issuer = await requireT3ExecutionIssuer(tx, inspection.issuerId, source.actor)
  const row = await tx.executorT3ExecutionGraph.findUnique({ where: { inspectionId: inspection.id } })
  if (!row) return executionRefused()
  await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_t3_execution_graphs WHERE id = ${row.id} FOR SHARE`)
  const current = await tx.executorT3ExecutionGraph.findUniqueOrThrow({ where: { id: row.id } })
  if (current.revokedAt || current.expiresAt.getTime() <= Date.now()) return executionRefused()
  const receipt = verifyExecutionReceipt(issuer.publicKey, issuer.keyId, T3_EXECUTION_GRAPH_DOMAIN,
    T3ExecutionReceiptSchema.parse(current.receipt))
  const graph = T3ExecutionGraphPayloadSchema.parse(JSON.parse(receipt.payload)), binding = graph.binding
  const descriptor = T3ExecutionIssuerDescriptorSchema.parse(issuer.descriptor)
  if (current.id !== executionBytesDigest(receipt.payload).slice(7)
    || executionDigest(current.payload) !== executionDigest(graph)
    || executionDigest(graph.custody) !== executionDigest(descriptor.custody)
    || executionDigest(graph.targets) !== executionDigest(operation.targets)
    || binding.actorReference !== executionDigest(operation.reference)
    || binding.initiationReference !== executionDigest(operation.initiation)
    || binding.requestSha256 !== `sha256:${operation.requestDigest}` || binding.relayHmac !== inspection.relayHmac
    || binding.executorId !== request.executorId || binding.environmentId !== request.environmentId
    || binding.connectionEpoch !== request.connectionEpoch || binding.runtimeGeneration !== request.runtimeGeneration
    || binding.correlationId !== request.correlationId || binding.commandId !== request.commandId
    || graph.sourceRevision !== request.sourceRevision || scope.executorId !== request.executorId
    || scope.environmentId !== request.environmentId || scope.connectionEpoch !== request.connectionEpoch
    || binding.sourceRootKey !== scope.sourceGrant.physicalRootKey
    || binding.sourceGeneration !== scope.sourceGrant.captureGeneration
    || request.input.threadId && request.input.threadId !== binding.threadId) return executionRefused()
  return { row: current, graph, issuer, inspection, binding: { ...binding,
    sourceEvidenceDigest: executionBytesDigest(receipt.payload) } }
}
