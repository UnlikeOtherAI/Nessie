import { requireUnisolatedLaunch } from './ticket-isolation.js'
import { createHash } from 'node:crypto'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  ExecutorT3HttpRequest, decodeExecutorT3Request, encodeExecutorT3Request, requestTargets,
  executorT3RpcInputPolicy,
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
import { admitT3ActorOperationTarget, admitT3ActorInspectionTarget, admitT3UiOperationTarget, actorOperationSource,
  prepareT3ActorReference, consumeT3ActorReference,
  t3ActorTargetScopes, matchesT3SourceScope,
  type T3ActorOperationReference, type T3ActorInitiationReference } from './actor-operation-authority.js'
import type { T3OperationSourceAccess } from './operation-source.js'
import { requireT3OperationLocks } from './operation-locks.js'
import type { T3ActorToolOperation } from './actor-tool-grant.js'
import { captureActorAuthorityReference, canonicalExecutorJson } from '@nessie/schemas'
import { lockT3HumanAuthorityRows } from './authority-locks.js'
import { requireT3LaunchInspection, requireT3InspectionTargets } from './operation-inspection-policy.js'
import { resolveT3ExecutionGraphTargets } from './native-execution-graph.js'
import { consumeVerifiedT3NativeAssociation } from './native-execution-association.js'
export { projectT3OperationResult, type T3OperationReply } from './operation-results.js'
export { admitT3ActorOperationTarget, admitT3UiOperationTarget, type T3ActorRoutingAdmission,
  type T3ActorOperationReference, type T3ActorInitiationReference } from './actor-operation-authority.js'
export { supportsT3ActorFiniteOperation } from './read-result-policy.js'
import { t3PairedLaunchInputDigest } from './paired-launch-origin.js'

export { lockT3OperationAdmissions } from './operation-locks.js'
export { readT3OperationReferenceStatus } from './operation-reference-status.js'

export type T3OperationRequest = ExecutorT3Request | ExecutorT3HttpRequest
export type T3OperationServices = T3CredentialServices & { publicOrigin: string; launchParentRunId?: string }
export type T3OperationReference = T3CredentialReference | T3ActorOperationReference
const admissionSeal = Symbol('nessie.t3.operation-admission')
export type T3OperationAdmission = Readonly<{
  actor: AuthorizedActionContext; reference: T3OperationReference; deadline: string
  requestDigest: string; request: T3OperationRequest; targets: readonly ExecutorT3Target[]
  initiation: T3InitiationReference | T3ActorInitiationReference | null; provenance: T3ThreadManagementProvenance | null
  purpose: 'read' | 'command'; mode: 'operation' | 'inspection'; [admissionSeal]: true
}>
type AdmissionAuthority = { kind: 'credential'; target: T3CredentialTarget }
  | { kind: 'actor'; prepared: Awaited<ReturnType<typeof prepareT3ActorReference>> }
const admissions = new WeakMap<T3OperationAdmission, { authority: AdmissionAuthority; fingerprint: string }>()
const httpCodec = Schema.toCodecJson(ExecutorT3HttpRequest)
const encode = (request: T3OperationRequest) => request.kind === 'request'
  ? encodeExecutorT3Request(request) : Schema.encodeSync(httpCodec)(request)
const digest = (request: T3OperationRequest) =>
  createHash('sha256').update(JSON.stringify(encode(request))).digest('hex')
const fingerprint = (value: T3OperationAdmission) => JSON.stringify([captureActorAuthorityReference(value.actor),
  value.actor.actionContext.agentId, value.reference, value.deadline,
  value.requestDigest, value.targets, value.purpose, value.mode, value.initiation, value.provenance])
const snapshotRequest = (request: T3OperationRequest) => request.kind === 'request'
  ? decodeExecutorT3Request(encode(request))
  : Schema.decodeUnknownSync(httpCodec, { onExcessProperty: 'error' })(encode(request))
const targetsOf = (request: T3OperationRequest): readonly ExecutorT3Target[] => request.kind === 'request'
  ? requestTargets(request)
  : 'params' in request ? [{ kind: 'thread', id: request.params.threadId, scope: 'existing' }] : []
const actorOperation = (request: T3OperationRequest): T3ActorToolOperation => {
  if (request.kind === 'http-request') {
    if (request.endpoint === 'shellSnapshot') return { method: 'orchestration.shellSnapshot' }
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  return { method: request.method, ...(request.method === 'orchestration.dispatchCommand'
    ? { command: request.input.type } : {}) }
}

const consumeOriginalTargets = async (tx: T3CredentialDb, source: T3OperationSourceAccess,
  request: T3OperationRequest, targets: readonly ExecutorT3Target[], reference: T3OperationReference,
  initiation: T3OperationAdmission['initiation'],
) => {
  if (request.kind === 'request' && request.method === 'orchestration.launchThread') {
    requireT3InspectionTargets(request.environmentId, targets)
    await requireUnisolatedLaunch(tx, request, targets,
      initiation && 'launchOrigin' in initiation ? initiation.launchOrigin?.parentRunId : undefined,
      undefined, source.actor.tenant.teamId)
    await resolveT3ExecutionGraphTargets(tx, source, { request, targets, reference, initiation,
      requestDigest: digest(request) })
  } else await consumeT3OperationTargets(tx, source, targets)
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
): Promise<T3OperationAdmission> => prepareCredentialOperation(services, input, signal, 'operation')

export const prepareT3OperationInspection = async (
  services: T3OperationServices, input: Parameters<typeof prepareT3OperationAdmission>[1], signal: AbortSignal,
): Promise<T3OperationAdmission> => prepareCredentialOperation(services, input, signal, 'inspection')

const prepareCredentialOperation = async (
  services: T3OperationServices, input: Parameters<typeof prepareT3OperationAdmission>[1], signal: AbortSignal,
  mode: T3OperationAdmission['mode'],
): Promise<T3OperationAdmission> => {
  if (signal.aborted) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  const request = snapshotRequest(input.request)
  if (mode === 'inspection') requireT3LaunchInspection(request)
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
    || request.connectionEpoch !== scope.connectionEpoch) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  if (request.kind === 'request' && !request.method.startsWith('orchestration.')) {
    // Issued credentials contain only explicit orchestration permissions.
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const targets = targetsOf(request)
  if (mode === 'inspection') {
    requireT3InspectionTargets(request.environmentId, targets)
    if (scope.scope.kind !== 'environment') throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const threadScope = scope.scope.kind === 'thread' ? scope.scope.threadId : null
  if (threadScope !== null && (targets.length === 0
    || targets.some(item => item.kind !== 'thread' || item.id !== threadScope))) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  await services.prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [credential.actor])
    if (mode === 'inspection') await requireUnisolatedLaunch(tx, request, targets,
      undefined, undefined, credential.actor.tenant.teamId)
    if (mode === 'operation') {
      await consumeOriginalTargets(tx, { actor: credential.actor, admissions: [credential.admission] }, request,
        targets, captureT3CredentialReference(credential), initiation ? captureT3InitiationReference(initiation) : null)
    }
  })
  if (signal.aborted) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  const admission: T3OperationAdmission = Object.freeze({ actor: credential.actor,
    reference: captureT3CredentialReference(credential),
    deadline: new Date(Math.min(Date.parse(scope.expiresAt), Date.parse(credential.expiresAt))).toISOString(),
    requestDigest: digest(request), request, targets, purpose, mode,
    initiation: initiation ? captureT3InitiationReference(initiation) : null,
    provenance: initiation?.provenance ?? null, [admissionSeal]: true as const })
  admissions.set(admission, { authority: { kind: 'credential', target }, fingerprint: fingerprint(admission) })
  return admission
}

/** Actual authorized tool actor; no browser principal/token or copied authority store. */
export const prepareT3ActorOperationAdmission = async (
  services: T3OperationServices, input: { actor: AuthorizedActionContext; request: T3OperationRequest },
  signal: AbortSignal,
): Promise<T3OperationAdmission> => prepareActorOperation(services, input, signal, 'mcp')

export const prepareT3ActorOperationInspection = async (
  services: T3OperationServices, input: { actor: AuthorizedActionContext; request: T3OperationRequest;
    mintPairedOrigin?: boolean },
  signal: AbortSignal,
): Promise<T3OperationAdmission> => prepareActorOperation(services, input, signal, 'mcp', 'inspection')

/** Actual user UI middleware calls this server-only entrypoint. The body cannot
 * select an actor or origin, and MCP cannot acquire this branch by omitting its agent.
 */
export const prepareT3UiOperationAdmission = async (
  services: T3OperationServices, input: { actor: AuthorizedActionContext; request: T3OperationRequest },
  signal: AbortSignal,
): Promise<T3OperationAdmission> => prepareActorOperation(services, input, signal, 'gateway')

const prepareActorOperation = async (
  services: T3OperationServices, input: { actor: AuthorizedActionContext; request: T3OperationRequest;
    mintPairedOrigin?: boolean },
  signal: AbortSignal,
  entrypoint: 'mcp' | 'gateway',
  mode: T3OperationAdmission['mode'] = 'operation',
): Promise<T3OperationAdmission> => {
  const request = snapshotRequest(input.request)
  if (mode === 'inspection') requireT3LaunchInspection(request)
  const target = { executorId: request.executorId,
    environmentId: request.environmentId, targets: targetsOf(request), purpose: t3OperationPurpose(request),
    operation: actorOperation(request),
    ...(request.kind === 'request' && request.method === 'orchestration.launchThread' && request.commandId
      ? { launchCommand: { commandId: request.commandId, input: request.input } } : {}),
    ...(input.mintPairedOrigin ? { mintPairedOrigin: true } : {}) }
  const routing = mode === 'inspection'
    ? await admitT3ActorInspectionTarget(services, input.actor, target, signal) : entrypoint === 'gateway'
    ? await admitT3UiOperationTarget(services, input.actor, target, signal)
    : await admitT3ActorOperationTarget(services, input.actor, target, signal)
  const origin = actorOperationSource(routing)
  return sealActorOperation(services, request, origin.reference,
    { actor: origin.actor, human: origin.source.actor }, signal, mode)
}

/** Restore protected persisted authority, never recast a captured actor as live ingress. */
export const refreshT3OperationInspection = async (
  services: T3OperationServices,
  input: { reference: T3OperationReference; request: T3OperationRequest
    initiation: T3OperationAdmission['initiation'] }, signal: AbortSignal,
): Promise<T3OperationAdmission> => {
  requireT3LaunchInspection(input.request)
  if (input.reference.kind !== 'actor') {
    if (!input.initiation || !('credential' in input.initiation)) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
    }
    return prepareT3OperationInspection(services, { request: input.request,
      credential: input.reference, initiation: input.initiation }, signal)
  }
  if (!input.initiation || canonicalExecutorJson(input.initiation)
    !== canonicalExecutorJson(input.reference.initiation)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  const prepared = await prepareT3ActorReference(services, input.reference)
  return sealActorOperation(services, snapshotRequest(input.request), input.reference, prepared, signal, 'inspection')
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
  mode: T3OperationAdmission['mode'] = 'operation',
): Promise<T3OperationAdmission> => {
  const purpose = t3OperationPurpose(request)
  const operation = actorOperation(request)
  // Legacy paired attempts retain inspection authority for receipt metadata.
  // Promotion and restored native effects require a bound launch origin.
  if (mode === 'operation' && operation.method === 'orchestration.launchThread'
    && !reference.initiation.launchOrigin && !reference.initiation.pairedLaunchOrigin) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  if (operation.method !== reference.operation.method || operation.command !== reference.operation.command
    || purpose !== reference.purpose || request.executorId !== reference.target.executorId
    || request.environmentId !== reference.target.environmentId
    || reference.target.sources.some(source => source.connectionEpoch !== request.connectionEpoch)
    || request.kind === 'request' && !request.method.startsWith('orchestration.')
    || purpose === 'command' && (request.kind !== 'request' || !request.commandId)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const targets = targetsOf(request)
  if (reference.initiation.pairedLaunchOrigin && (request.kind !== 'request'
    || reference.initiation.pairedLaunchOrigin.commandId !== request.commandId
    || reference.initiation.pairedLaunchOrigin.requestDigest !== t3PairedLaunchInputDigest(request.input))) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  if (mode === 'inspection') {
    requireT3LaunchInspection(request)
    requireT3InspectionTargets(request.environmentId, targets)
  }
  const expectedScopes = mode === 'inspection' ? [{ kind: 'environment' as const }]
    : t3ActorTargetScopes({ executorId: request.executorId, environmentId: request.environmentId,
      targets, purpose, operation })
  if (expectedScopes.length !== reference.target.sources.length
    || expectedScopes.some((scope, index) => !matchesT3SourceScope(scope, reference.target.sources[index]!.scope))) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const source = await services.prisma.$transaction(async tx => {
    const current = await consumeT3ActorReference(tx, reference, prepared)
    if (mode === 'inspection') await requireUnisolatedLaunch(tx, request, targets,
      reference.initiation.launchOrigin?.parentRunId, undefined, current.actor.tenant.teamId)
    if (mode === 'operation') {
      await consumeOriginalTargets(tx, current, request, targets, reference, reference.initiation)
    }
    return current
  })
  signal.throwIfAborted()
  const admission: T3OperationAdmission = Object.freeze({ actor: prepared.actor, reference: structuredClone(reference),
    deadline: new Date(Math.min(Date.parse(reference.expiresAt),
      ...source.admissions.map(row => Date.parse(row.expiresAt)))).toISOString(),
    requestDigest: digest(request), request, targets, purpose, mode, initiation: structuredClone(reference.initiation),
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
): Promise<T3OperationSourceAccess> => consumeOperationSource(tx, admission, 'operation')

export const consumeT3OperationInspectionSource = async (
  tx: T3CredentialDb, admission: T3OperationAdmission,
): Promise<T3OperationSourceAccess> => consumeOperationSource(tx, admission, 'inspection')

const consumeOperationSource = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, mode: T3OperationAdmission['mode'],
): Promise<T3OperationSourceAccess> => {
  const seal = admissions.get(admission)
  if (!seal || admission.mode !== mode || seal.fingerprint !== fingerprint(admission)
    || admission.requestDigest !== digest(admission.request)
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
  if (mode === 'operation') {
    await consumeOriginalTargets(tx, source, admission.request, admission.targets,
      admission.reference, admission.initiation)
  }
  else {
    requireT3LaunchInspection(admission.request)
    await requireUnisolatedLaunch(tx, admission.request, admission.targets,
      admission.reference.kind === 'actor' ? admission.reference.initiation.launchOrigin?.parentRunId : undefined,
      undefined, source.actor.tenant.teamId)
    requireT3InspectionTargets(admission.request.environmentId, admission.targets)
    if (source.admissions.length !== 1 || source.admissions[0]!.scope.kind !== 'environment'
      || source.admissions[0]!.purpose !== 'command') throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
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

/** Native effects require current original admission and enrolled service output. */
export const consumeT3NativeEffectAdmission = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, selection: T3EffectSelection,
) => consumeVerifiedT3NativeAssociation(tx, admission, selection)
