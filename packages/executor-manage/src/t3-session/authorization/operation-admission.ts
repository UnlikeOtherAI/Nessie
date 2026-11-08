import { createHash } from 'node:crypto'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  ExecutorT3HttpRequest, decodeExecutorT3Request, encodeExecutorT3Request, requestTargets,
  executorT3RpcInputPolicy, T3EffectSelectionSchema,
  type ExecutorT3Request, type ExecutorT3Target, type T3EffectSelection,
} from '@nessie/schemas/t3-session'
import * as Schema from 'effect/Schema'
import { captureT3CredentialReference, consumeT3CredentialReference, refreshT3CredentialReference,
  type T3AuthenticatedCredential, type T3CredentialReference } from './credential-access.js'
import type { T3CredentialServices, T3CredentialTarget } from './credential-authority.js'
import type { T3CredentialDb } from './credential-store.js'
import { consumeT3OperationTargets } from './operation-targets.js'
import { T3EnvironmentError } from './errors.js'
import { captureT3InitiationReference, consumeT3OperationInitiation, restoreT3OperationInitiation,
  type T3OperationInitiation, type T3InitiationReference,
  type T3ThreadManagementProvenance } from './operation-initiation.js'
export { projectT3OperationResult, type T3OperationReply } from './operation-results.js'

export type T3OperationRequest = ExecutorT3Request | ExecutorT3HttpRequest
export type T3OperationServices = T3CredentialServices & { publicOrigin: string }
const admissionSeal = Symbol('nessie.t3.operation-admission')
export type T3OperationAdmission = Readonly<{
  actor: AuthorizedActionContext; reference: T3CredentialReference; deadline: string
  requestDigest: string; request: T3OperationRequest; targets: readonly ExecutorT3Target[]
  initiation: T3InitiationReference | null; provenance: T3ThreadManagementProvenance | null
  purpose: 'read' | 'command'; [admissionSeal]: true
}>
const admissions = new WeakMap<T3OperationAdmission, { target: T3CredentialTarget; fingerprint: string }>()
const httpCodec = Schema.toCodecJson(ExecutorT3HttpRequest)
const encode = (request: T3OperationRequest) => request.kind === 'request'
  ? encodeExecutorT3Request(request) : Schema.encodeSync(httpCodec)(request)
const digest = (request: T3OperationRequest) => createHash('sha256').update(JSON.stringify(encode(request))).digest('hex')
const fingerprint = (value: T3OperationAdmission) => JSON.stringify([value.reference, value.deadline,
  value.requestDigest, value.targets, value.purpose, value.initiation, value.provenance])

/** Structural operation policy; vcs.listRefs(refresh:true) mutates even though the old ledger says no receipt. */
export const t3OperationPurpose = (request: T3OperationRequest): 'read' | 'command' => {
  if (request.kind === 'http-request') return 'read'
  return executorT3RpcInputPolicy(request).receipt === 'none' ? 'read' : 'command'
}

/** Original decoded input is snapshotted through its codec; DTO routing never establishes runtime custody. */
export const prepareT3OperationAdmission = async (
  services: T3OperationServices,
  input: { request: T3OperationRequest; credential: T3AuthenticatedCredential | T3CredentialReference
    initiation?: T3OperationInitiation | T3InitiationReference },
  signal: AbortSignal,
): Promise<T3OperationAdmission> => {
  if (signal.aborted) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  const request = input.request.kind === 'request' ? decodeExecutorT3Request(encode(input.request))
    : Schema.decodeUnknownSync(httpCodec, { onExcessProperty: 'error' })(encode(input.request))
  const reference = 'version' in input.credential ? input.credential : captureT3CredentialReference(input.credential)
  const family = await services.prisma.executorT3CredentialFamily.findUnique({ where: { id: reference.familyId },
    include: { environment: { select: { routeKey: true } } } })
  if (!family) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  const target = { routeKey: family.environment.routeKey, publicOrigin: services.publicOrigin }
  const purpose = t3OperationPurpose(request)
  if (purpose === 'command' && request.kind === 'request' && !request.commandId) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_REQUEST_INVALID')
  }
  const credential = await refreshT3CredentialReference(services, reference, target, purpose)
  const initiation = input.initiation === undefined ? null : 'version' in input.initiation
    ? restoreT3OperationInitiation(input.initiation, credential) : input.initiation
  if (purpose === 'command' && !initiation) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  if (initiation) consumeT3OperationInitiation(initiation, credential)
  const scope = credential.admission
  if (request.executorId !== scope.executorId || request.environmentId !== scope.environmentId
    || request.connectionEpoch !== scope.connectionEpoch) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  if (request.kind === 'request' && !request.method.startsWith('orchestration.')) {
    // Issued credentials contain only explicit orchestration permissions.
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const targets: readonly ExecutorT3Target[] = request.kind === 'request' ? requestTargets(request)
    : 'params' in request ? [{ kind: 'thread', id: request.params.threadId, scope: 'existing' }] : []
  const threadScope = scope.scope.kind === 'thread' ? scope.scope.threadId : null
  if (threadScope !== null && (targets.length === 0
    || targets.some(item => item.kind !== 'thread' || item.id !== threadScope))) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  await services.prisma.$transaction(tx => consumeT3OperationTargets(tx, credential, targets))
  if (signal.aborted) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  const admission: T3OperationAdmission = Object.freeze({ actor: credential.actor,
    reference: captureT3CredentialReference(credential),
    deadline: new Date(Math.min(Date.parse(scope.expiresAt), Date.parse(credential.expiresAt))).toISOString(),
    requestDigest: digest(request), request, targets, purpose,
    initiation: initiation ? captureT3InitiationReference(initiation) : null,
    provenance: initiation?.provenance ?? null, [admissionSeal]: true as const })
  admissions.set(admission, { target, fingerprint: fingerprint(admission) })
  return admission
}

/** Broker calls this inside its existing receipt/delivery transaction, immediately before the effect or release. */
export const consumeT3OperationAdmission = async (
  tx: T3CredentialDb, admission: T3OperationAdmission,
): Promise<void> => {
  await consumeT3OperationCredential(tx, admission)
}

/** Result projection shares the final credential check instead of restoring authority from routing fields. */
export const consumeT3OperationCredential = async (
  tx: T3CredentialDb, admission: T3OperationAdmission,
): Promise<T3AuthenticatedCredential> => {
  const seal = admissions.get(admission)
  if (!seal || seal.fingerprint !== fingerprint(admission) || admission.requestDigest !== digest(admission.request)
    || Date.parse(admission.deadline) <= Date.now()) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  const credential = await consumeT3CredentialReference(tx, admission.reference, admission.actor,
    seal.target, admission.purpose)
  if (admission.initiation) restoreT3OperationInitiation(admission.initiation, credential)
  await consumeT3OperationTargets(tx, credential, admission.targets)
  if (Date.parse(admission.deadline) <= Date.now()) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  return credential
}

/** No alias row, provider session ID or routing DTO may supply the missing protected native association. */
export const consumeT3NativeEffectAdmission = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, selection: T3EffectSelection,
): Promise<never> => {
  await consumeT3OperationAdmission(tx, admission)
  const parsed = T3EffectSelectionSchema.safeParse(selection)
  const request = admission.request
  if (admission.purpose !== 'command' || !admission.provenance || !parsed.success || request.kind !== 'request') {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const target = parsed.data
  if (target.executorId !== request.executorId || target.environmentId !== request.environmentId
    || target.connectionEpoch !== request.connectionEpoch || target.runtimeGeneration !== request.runtimeGeneration
    || target.correlationId !== request.correlationId || target.commandId !== request.commandId
    || !admission.targets.some(item => item.kind === 'thread' && item.id === target.threadId)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  // The broker separately binds selection.requestDigest to its stored HMAC receipt.
  // Native alias/custody evidence must come from the protected association producer.
  throw new T3EnvironmentError('T3_ENVIRONMENT_NATIVE_AUTHORITY_UNBOUND')
}
