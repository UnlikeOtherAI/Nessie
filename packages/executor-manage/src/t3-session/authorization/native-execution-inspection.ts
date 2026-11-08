import { randomBytes, createHash } from 'node:crypto'
import { Prisma, type ExecutorT3ExecutionInspection, type ExecutorT3ExecutionIssuer } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { decodeExecutorT3Request, encodeExecutorT3Request, T3ExecutionInspectionSchema,
  type T3ExecutionInspection, type ExecutorT3Request } from '@nessie/schemas/t3-session'
import { decryptExecutorCommandJson, encryptExecutorCommandJson } from '../../executor-command-codec.js'
import { t3RelayDigest } from '../broker/crypto.js'
import { captureT3OperationReference, consumeT3OperationInspectionSource,
  type T3OperationAdmission, type T3OperationReference } from './operation-admission.js'
import type { T3CredentialDb } from './credential-store.js'
import { executionDigest, executionRefused } from './native-execution-crypto.js'
import { requireT3ExecutionIssuer } from './native-execution-owner.js'
import { matchesT3InspectionInitiator } from './inspection-retry-policy.js'
import type { T3EnvironmentAdmission } from './admission.js'
import type { T3OperationSourceAccess } from './operation-source.js'

export type T3NativeInspectionInput = {
  issuerId: string; relayHmac: string; fingerprintKeyVersion: string; encryptionKeyRing: EncryptionKeyRingInput
}
const inspectionSeal = Symbol('nessie.t3.native-execution-inspection')
export type T3NativeExecutionInspection = Readonly<{ inspectionId: string; expiresAt: string
  [inspectionSeal]: true }>
const inspections = new WeakMap<T3NativeExecutionInspection, string>()
const sealInspection = (challenge: T3ExecutionInspection): T3NativeExecutionInspection => {
  const opaque = Object.freeze({ inspectionId: challenge.inspectionId,
    expiresAt: new Date(challenge.expiresAtMs).toISOString(), [inspectionSeal]: true as const })
  inspections.set(opaque, JSON.stringify(T3ExecutionInspectionSchema.parse(challenge)))
  return opaque
}
export const captureT3NativeExecutionInspection = (opaque: T3NativeExecutionInspection): string => {
  const payload = inspections.get(opaque)
  if (!payload || Date.parse(opaque.expiresAt) <= Date.now()) return executionRefused()
  return payload
}

/** Same protected envelope used by the relay; never an authority-bearing caller DTO. */
export const captureT3ExecutionOperation = (admission: T3OperationAdmission) => ({ version: 1 as const,
  credential: captureT3OperationReference(admission), initiation: admission.initiation })

export type T3ExecutionInspectionContext = {
  source: T3OperationSourceAccess; scope: T3EnvironmentAdmission;
  request: Extract<ExecutorT3Request, { method: 'orchestration.launchThread' }>;
  original: ReturnType<typeof captureT3ExecutionOperation>;
}
export const consumeT3ExecutionInspectionContext = async (tx: T3CredentialDb, admission: T3OperationAdmission
): Promise<T3ExecutionInspectionContext> => {
  const source = await consumeT3OperationInspectionSource(tx, admission)
  const request = admission.request, scope = source.admissions[0]
  if (request.kind !== 'request' || request.method !== 'orchestration.launchThread' || !request.commandId
    || !admission.initiation || !admission.provenance || source.admissions.length !== 1
    || !scope || scope.scope.kind !== 'environment' || scope.purpose !== 'command'
    || scope.executorId !== request.executorId || scope.environmentId !== request.environmentId
    || scope.connectionEpoch !== request.connectionEpoch) return executionRefused()
  return { source, scope, request, original: captureT3ExecutionOperation(admission) }
}

/** Persist non-executing inspection before any graph observation or command relay.
 * Caller prelocks opaque admissions before its existing signed executor transaction.
 */
export const createT3NativeExecutionInspection = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, input: T3NativeInspectionInput,
): Promise<T3NativeExecutionInspection> => {
  const { source, scope, request, original } = await consumeT3ExecutionInspectionContext(tx, admission)
  const issuer = await requireT3ExecutionIssuer(tx, input.issuerId, source.actor)
  if (issuer.executorId !== request.executorId) return executionRefused()
  const encoded = encodeExecutorT3Request(request)
  if (Buffer.byteLength(JSON.stringify(encoded), 'utf8') > 262144) return executionRefused()
  const digest = t3RelayDigest(input.encryptionKeyRing, encoded, input.fingerprintKeyVersion)
  if (digest.digest !== input.relayHmac) return executionRefused()
  const key = { executorId: request.executorId, environmentId: request.environmentId,
    correlationId: request.correlationId }
  const existing = await tx.executorT3ExecutionInspection.findUnique({ where: {
    executorId_environmentId_correlationId: key,
  } })
  if (existing) {
    if (existing.issuerId !== issuer.id || existing.revokedAt || existing.expiresAt.getTime() <= Date.now()
      || existing.requestSha256 !== `sha256:${admission.requestDigest}` || existing.relayHmac !== input.relayHmac
      || existing.fingerprintKeyVersion !== input.fingerprintKeyVersion
      || !matchesT3InspectionInitiator(admission, existing.authorityReference)) return executionRefused()
    return sealInspection(T3ExecutionInspectionSchema.parse(existing.challenge))
  }
  const now = Date.now(), id = randomBytes(32).toString('hex')
  const expiresAtMs = Math.min(now + 5000, Date.parse(admission.deadline), issuer.expiresAt.getTime(),
    Date.parse(scope.sourceGrant.expiresAt))
  if (expiresAtMs <= now) return executionRefused()
  const challenge = T3ExecutionInspectionSchema.parse({ version: 1, inspectionId: id,
    issuerKeyId: issuer.keyId, nonce: randomBytes(32).toString('hex'), ...key,
    connectionEpoch: request.connectionEpoch, runtimeGeneration: request.runtimeGeneration,
    commandId: request.commandId, requestSha256: `sha256:${admission.requestDigest}`, relayHmac: digest.digest,
    actorReference: executionDigest(original.credential), initiationReference: executionDigest(admission.initiation),
    sourceRootKey: scope.sourceGrant.physicalRootKey, sourceGeneration: scope.sourceGrant.captureGeneration,
    sourceRevision: request.sourceRevision, targets: admission.targets, issuedAtMs: now, expiresAtMs,
  })
  await tx.executorT3ExecutionInspection.create({ data: { id, issuerId: issuer.id, ...key,
    requestSha256: challenge.requestSha256, relayHmac: digest.digest, fingerprintKeyVersion: digest.version,
    requestCiphertext: encryptExecutorCommandJson(input.encryptionKeyRing, { request: encoded }),
    authorityReference: original as unknown as Prisma.InputJsonObject, challenge,
    createdAt: new Date(now), expiresAt: new Date(expiresAtMs),
  } })
  return sealInspection(challenge)
}

/** Bounded protected candidates only. Refresh outside the transaction; then
 * prelock the complete batch and reconsume under the canonical daemon verifier.
 */
export const pendingT3NativeExecutionInspections = async (
  db: T3CredentialDb, executorId: string, encryptionKeyRing: EncryptionKeyRingInput,
) => {
  const rows = await db.executorT3ExecutionInspection.findMany({ where: { executorId,
    revokedAt: null, expiresAt: { gt: new Date() }, graph: null },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 64 })
  return rows.map(row => restoreInspection(row, encryptionKeyRing))
}

export const readT3NativeExecutionInspection = async (
  db: T3CredentialDb, executorId: string, inspectionId: string, encryptionKeyRing: EncryptionKeyRingInput,
) => {
  const row = await db.executorT3ExecutionInspection.findUnique({ where: { id: inspectionId } })
  if (!row || row.executorId !== executorId) return executionRefused()
  const accepted = row.expiresAt.getTime() <= Date.now()
    ? await db.executorT3ExecutionGraph.findUnique({ where: { inspectionId } }) : null
  return restoreInspection(row, encryptionKeyRing,
    Boolean(accepted && !accepted.revokedAt && accepted.expiresAt.getTime() > Date.now()))
}

const restoreInspection = (
  row: ExecutorT3ExecutionInspection,
  encryptionKeyRing: EncryptionKeyRingInput,
  acceptedGraph = false,
) => {
  if (row.revokedAt || !acceptedGraph && row.expiresAt.getTime() <= Date.now()) return executionRefused()
  const request = decodeExecutorT3Request(decryptExecutorCommandJson(encryptionKeyRing, row.requestCiphertext).request)
  const encoded = encodeExecutorT3Request(request)
  const sha = `sha256:${createHash('sha256').update(JSON.stringify(encoded)).digest('hex')}`
  const wrapper = row.authorityReference as unknown as { version: number; credential: T3OperationReference
    initiation: T3OperationAdmission['initiation'] }
  if (!wrapper || wrapper.version !== 1 || !wrapper.credential || !wrapper.initiation
    || sha !== row.requestSha256 || request.executorId !== row.executorId
    || request.environmentId !== row.environmentId || request.correlationId !== row.correlationId
    || t3RelayDigest(encryptionKeyRing, encoded, row.fingerprintKeyVersion).digest !== row.relayHmac) {
    return executionRefused()
  }
  return { inspectionId: row.id, issuerId: row.issuerId, request, reference: wrapper.credential,
    initiation: wrapper.initiation, challenge: T3ExecutionInspectionSchema.parse(row.challenge),
    relayHmac: row.relayHmac, fingerprintKeyVersion: row.fingerprintKeyVersion }
}

/** A poll or graph intake cannot use the stale candidate as authorization. */
export const consumeT3NativeExecutionInspection = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, inspectionId: string,
): Promise<T3ExecutionInspectionContext & { row: ExecutorT3ExecutionInspection;
  issuer: ExecutorT3ExecutionIssuer; challenge: T3ExecutionInspection }> => {
  const context = await consumeT3ExecutionInspectionContext(tx, admission)
  const row = await tx.executorT3ExecutionInspection.findUnique({ where: { id: inspectionId } })
  if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()
    || row.requestSha256 !== `sha256:${admission.requestDigest}`
    || executionDigest(row.authorityReference) !== executionDigest(context.original)) return executionRefused()
  const issuer = await requireT3ExecutionIssuer(tx, row.issuerId, context.source.actor)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_t3_execution_inspections WHERE id = ${row.id} FOR UPDATE`)
  const current = await tx.executorT3ExecutionInspection.findUniqueOrThrow({ where: { id: row.id } })
  if (current.revokedAt || current.expiresAt.getTime() <= Date.now()) return executionRefused()
  const challenge = T3ExecutionInspectionSchema.parse(current.challenge)
  if (issuer.executorId !== context.request.executorId || challenge.issuerKeyId !== issuer.keyId
    || challenge.sourceRootKey !== context.scope.sourceGrant.physicalRootKey
    || challenge.sourceGeneration !== context.scope.sourceGrant.captureGeneration
    || challenge.executorId !== context.request.executorId || challenge.environmentId !== context.request.environmentId
    || challenge.connectionEpoch !== context.request.connectionEpoch
    || challenge.runtimeGeneration !== context.request.runtimeGeneration) return executionRefused()
  return { ...context, row: current, issuer, challenge }
}

/** Re-sign only the original persisted challenge after current authority reconsume. */
export const refreshT3NativeExecutionInspection = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, inspectionId: string,
): Promise<T3NativeExecutionInspection> =>
  sealInspection((await consumeT3NativeExecutionInspection(tx, admission, inspectionId)).challenge)

/** Compare genuine current ingress before restoring a saved reference selected
 * by correlation. This grants no signing, graph or effect authority, and never
 * replaces or renews the saved initiator. Accepted graph retries remain bounded
 * by that graph's original parent deadline after the challenge window closes.
 */
export const consumeT3NativeExecutionInspectionInitiator = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, inspectionId: string,
): Promise<void> => {
  const context = await consumeT3ExecutionInspectionContext(tx, admission)
  const row = await tx.executorT3ExecutionInspection.findUnique({ where: { id: inspectionId } })
  if (!row || row.revokedAt || row.executorId !== context.request.executorId
    || row.environmentId !== context.request.environmentId || row.correlationId !== context.request.correlationId
    || row.requestSha256 !== `sha256:${admission.requestDigest}`
    || !matchesT3InspectionInitiator(admission, row.authorityReference)) return executionRefused()
  const issuer = await requireT3ExecutionIssuer(tx, row.issuerId, context.source.actor)
  const challenge = T3ExecutionInspectionSchema.parse(row.challenge)
  if (issuer.executorId !== context.request.executorId || challenge.issuerKeyId !== issuer.keyId
    || challenge.connectionEpoch !== context.request.connectionEpoch
    || challenge.runtimeGeneration !== context.request.runtimeGeneration
    || challenge.sourceRootKey !== context.scope.sourceGrant.physicalRootKey
    || challenge.sourceGeneration !== context.scope.sourceGrant.captureGeneration) return executionRefused()
  if (row.expiresAt.getTime() <= Date.now()) {
    const graph = await tx.executorT3ExecutionGraph.findUnique({ where: { inspectionId } })
    if (!graph || graph.revokedAt || graph.expiresAt.getTime() <= Date.now()) return executionRefused()
  }
}
