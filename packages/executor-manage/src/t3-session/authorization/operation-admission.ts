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
import { admitT3ActorOperationTarget, admitT3UiOperationTarget, actorOperationSource,
  prepareT3ActorReference, consumeT3ActorReference,
  t3ActorTargetScopes, matchesT3SourceScope,
  type T3ActorOperationReference, type T3ActorInitiationReference } from './actor-operation-authority.js'
import type { T3OperationSourceAccess } from './operation-source.js'
import { requireT3OperationLocks } from './operation-locks.js'
import type { T3ActorToolOperation } from './actor-tool-grant.js'
import { captureActorAuthorityReference } from '@nessie/schemas'
import { lockT3HumanAuthorityRows } from './authority-locks.js'
export { projectT3OperationResult, type T3OperationReply } from './operation-results.js'
export { admitT3ActorOperationTarget, admitT3UiOperationTarget, type T3ActorRoutingAdmission,
  type T3ActorOperationReference, type T3ActorInitiationReference } from './actor-operation-authority.js'
export { supportsT3ActorFiniteOperation } from './read-result-policy.js'
export { lockT3OperationAdmissions } from './operation-locks.js'
export { readT3OperationReferenceStatus } from './operation-reference-status.js'

export type T3OperationRequest = ExecutorT3Request | ExecutorT3HttpRequest
export type T3OperationServices = T3CredentialServices & { publicOrigin: string }
export type T3OperationReference = T3CredentialReference | T3ActorOperationReference
const admissionSeal = Symbol('nessie.t3.operation-admission')
export type T3OperationAdmission = Readonly<{
  actor: AuthorizedActionContext; reference: T3OperationReference; deadline: string
  requestDigest: string; request: T3OperationRequest; targets: readonly ExecutorT3Target[]
  initiation: T3InitiationReference | T3ActorInitiationReference | null; provenance: T3ThreadManagementProvenance | null
  purpose: 'read' | 'command'; [admissionSeal]: true
}>
type AdmissionAuthority = { kind: 'credential'; target: T3CredentialTarget }
  | { kind: 'actor'; prepared: Awaited<ReturnType<typeof prepareT3ActorReference>> }
const admissions = new WeakMap<T3OperationAdmission, { authority: AdmissionAuthority; fingerprint: string }>()
const httpCodec = Schema.toCodecJson(ExecutorT3HttpRequest)
const encode = (request: T3OperationRequest) => request.kind === 'request'
  ? encodeExecutorT3Request(request) : Schema.encodeSync(httpCodec)(request)
const digest = (request: T3OperationRequest) => createHash('sha256').update(JSON.stringify(encode(request))).digest('hex')
const fingerprint = (value: T3OperationAdmission) => JSON.stringify([captureActorAuthorityReference(value.actor),
  value.actor.actionContext.agentId, value.reference, value.deadline,
  value.requestDigest, value.targets, value.purpose, value.initiation, value.provenance])
const snapshotRequest = (request: T3OperationRequest) => request.kind === 'request'
  ? decodeExecutorT3Request(encode(request))
  : Schema.decodeUnknownSync(httpCodec, { onExcessProperty: 'error' })(encode(request))
const targetsOf = (request: T3OperationRequest): readonly ExecutorT3Target[] => request.kind === 'request'
  ? requestTargets(request) : 'params' in request ? [{ kind: 'thread', id: request.params.threadId, scope: 'existing' }] : []
const actorOperation = (request: T3OperationRequest): T3ActorToolOperation => {
  if (request.kind === 'http-request') {
    if (request.endpoint === 'shellSnapshot') return { method: 'orchestration.shellSnapshot' }
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  return { method: request.method, ...(request.method === 'orchestration.dispatchCommand'
    ? { command: request.input.type } : {}) }
}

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
  const request = snapshotRequest(input.request)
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
  const targets = targetsOf(request)
  const threadScope = scope.scope.kind === 'thread' ? scope.scope.threadId : null
  if (threadScope !== null && (targets.length === 0
    || targets.some(item => item.kind !== 'thread' || item.id !== threadScope))) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  await services.prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [credential.actor])
    await consumeT3OperationTargets(tx, { actor: credential.actor, admissions: [credential.admission] }, targets)
  })
  if (signal.aborted) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  const admission: T3OperationAdmission = Object.freeze({ actor: credential.actor,
    reference: captureT3CredentialReference(credential),
    deadline: new Date(Math.min(Date.parse(scope.expiresAt), Date.parse(credential.expiresAt))).toISOString(),
    requestDigest: digest(request), request, targets, purpose,
    initiation: initiation ? captureT3InitiationReference(initiation) : null,
    provenance: initiation?.provenance ?? null, [admissionSeal]: true as const })
  admissions.set(admission, { authority: { kind: 'credential', target }, fingerprint: fingerprint(admission) })
  return admission
}

/** Actual authorized tool actor; no browser principal/token or copied authority store. */
export const prepareT3ActorOperationAdmission = async (
  services: T3OperationServices, input: { actor: AuthorizedActionContext; request: T3OperationRequest }, signal: AbortSignal,
): Promise<T3OperationAdmission> => prepareActorOperation(services, input, signal, 'mcp')

/** Actual user UI middleware calls this server-only entrypoint. The body cannot
 * select an actor or origin, and MCP cannot acquire this branch by omitting its agent.
 */
export const prepareT3UiOperationAdmission = async (
  services: T3OperationServices, input: { actor: AuthorizedActionContext; request: T3OperationRequest }, signal: AbortSignal,
): Promise<T3OperationAdmission> => prepareActorOperation(services, input, signal, 'gateway')

const prepareActorOperation = async (
  services: T3OperationServices, input: { actor: AuthorizedActionContext; request: T3OperationRequest }, signal: AbortSignal,
  entrypoint: 'mcp' | 'gateway',
): Promise<T3OperationAdmission> => {
  const request = snapshotRequest(input.request)
  const target = { executorId: request.executorId,
    environmentId: request.environmentId, targets: targetsOf(request), purpose: t3OperationPurpose(request),
    operation: actorOperation(request) }
  const routing = entrypoint === 'gateway'
    ? await admitT3UiOperationTarget(services, input.actor, target, signal)
    : await admitT3ActorOperationTarget(services, input.actor, target, signal)
  const origin = actorOperationSource(routing)
  return sealActorOperation(services, request, origin.reference,
    { actor: origin.actor, human: origin.source.actor }, signal)
}

export const refreshT3ActorOperationAdmission = async (
  services: T3OperationServices, input: { reference: T3ActorOperationReference; request: T3OperationRequest },
  signal: AbortSignal,
): Promise<T3OperationAdmission> => {
  signal.throwIfAborted()
  const request = snapshotRequest(input.request)
  const prepared = await prepareT3ActorReference(services, input.reference)
  return sealActorOperation(services, request, input.reference, prepared, signal)
}

const sealActorOperation = async (services: T3OperationServices, request: T3OperationRequest,
  reference: T3ActorOperationReference, prepared: Awaited<ReturnType<typeof prepareT3ActorReference>>,
  signal: AbortSignal,
): Promise<T3OperationAdmission> => {
  const purpose = t3OperationPurpose(request)
  const operation = actorOperation(request)
  if (operation.method !== reference.operation.method || operation.command !== reference.operation.command
    || purpose !== reference.purpose || request.executorId !== reference.target.executorId
    || request.environmentId !== reference.target.environmentId
    || reference.target.sources.some(source => source.connectionEpoch !== request.connectionEpoch)
    || request.kind === 'request' && !request.method.startsWith('orchestration.')
    || purpose === 'command' && (request.kind !== 'request' || !request.commandId)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const targets = targetsOf(request)
  const expectedScopes = t3ActorTargetScopes({ executorId: request.executorId,
    environmentId: request.environmentId, targets, purpose, operation })
  if (expectedScopes.length !== reference.target.sources.length
    || expectedScopes.some((scope, index) => !matchesT3SourceScope(scope, reference.target.sources[index]!.scope))) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const source = await services.prisma.$transaction(async tx => {
    const current = await consumeT3ActorReference(tx, reference, prepared)
    await consumeT3OperationTargets(tx, current, targets)
    return current
  })
  signal.throwIfAborted()
  const admission: T3OperationAdmission = Object.freeze({ actor: prepared.actor, reference: structuredClone(reference),
    deadline: new Date(Math.min(Date.parse(reference.expiresAt),
      ...source.admissions.map(row => Date.parse(row.expiresAt)))).toISOString(),
    requestDigest: digest(request), request, targets, purpose, initiation: structuredClone(reference.initiation),
    provenance: purpose === 'command' ? Object.freeze({ createdBy: reference.initiation.actorType,
      creationSource: reference.initiation.entrypoint === 'gateway' ? 'web' as const : 'mcp' as const }) : null,
    [admissionSeal]: true as const })
  admissions.set(admission, { authority: { kind: 'actor', prepared }, fingerprint: fingerprint(admission) })
  return admission
}

export const captureT3OperationReference = (admission: T3OperationAdmission): T3OperationReference => {
  const seal = admissions.get(admission)
  if (!seal || seal.fingerprint !== fingerprint(admission) || admission.requestDigest !== digest(admission.request)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  return structuredClone(admission.reference)
}

/** Broker calls this inside its existing receipt/delivery transaction, immediately before the effect or release. */
export const consumeT3OperationAdmission = async (
  tx: T3CredentialDb, admission: T3OperationAdmission,
): Promise<void> => {
  await consumeT3OperationSource(tx, admission)
}

/** Result projection shares the final credential check instead of restoring authority from routing fields. */
export const consumeT3OperationSource = async (
  tx: T3CredentialDb, admission: T3OperationAdmission,
): Promise<T3OperationSourceAccess> => {
  const seal = admissions.get(admission)
  if (!seal || seal.fingerprint !== fingerprint(admission) || admission.requestDigest !== digest(admission.request)
    || Date.parse(admission.deadline) <= Date.now()) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  requireT3OperationLocks(tx, admission)
  let source: T3OperationSourceAccess
  if (seal.authority.kind === 'actor' && admission.reference.kind === 'actor') {
    source = await consumeT3ActorReference(tx, admission.reference, seal.authority.prepared)
  } else if (seal.authority.kind === 'credential' && admission.reference.kind !== 'actor') {
    const credential = await consumeT3CredentialReference(tx, admission.reference, admission.actor,
      seal.authority.target, admission.purpose)
    if (admission.initiation) {
      if (!('credential' in admission.initiation)) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
      restoreT3OperationInitiation(admission.initiation, credential)
    }
    source = { actor: credential.actor, admissions: [credential.admission] }
  } else throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  await consumeT3OperationTargets(tx, source, admission.targets)
  if (Date.parse(admission.deadline) <= Date.now()) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  return source
}

/** Owner lease issuer consumes this opaque operation; never accepts a client-authored ledger DTO. */
export const consumeT3OperationReadGrantLedger = async (tx: T3CredentialDb, admission: T3OperationAdmission) => {
  const source = await consumeT3OperationSource(tx, admission)
  if (admission.purpose !== 'read') throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  return { actor: source.actor, requestDigest: admission.requestDigest, correlationId: admission.request.correlationId,
    runtimeGeneration: admission.request.runtimeGeneration, sourceRevision: admission.request.sourceRevision,
    expiresAt: admission.deadline, scopes: source.admissions.map(row => ({ executorId: row.executorId,
      environmentId: row.environmentId, connectionEpoch: row.connectionEpoch, scope: row.scope,
      sourceGrant: { ...row.sourceGrant, expiresAt: new Date(row.sourceGrant.expiresAt) } })) }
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
