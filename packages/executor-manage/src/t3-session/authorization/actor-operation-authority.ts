import { requireUnisolatedLaunch } from './ticket-isolation.js'
import { AuthorizedActionContextSchema, captureActorAuthorityReference,
  matchesActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import type { ExecutorT3Target } from '@nessie/schemas/t3-session'
import { consumeT3EnvironmentScope, type T3EnvironmentAdmission, type T3EnvironmentScope } from './admission.js'
import type { T3CredentialServices } from './credential-authority.js'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationSourceAccess } from './operation-source.js'
import { requireT3EnvironmentHuman } from './human.js'
import { consumeT3OperationTargets } from './operation-targets.js'
import { consumeT3ActorToolGrant, type T3ActorToolOperation } from './actor-tool-grant.js'
import { lockT3HumanAuthorityRows } from './authority-locks.js'
import { isT3UiReadActor } from './ui-read-policy.js'
import { T3EnvironmentError } from './errors.js'
import { requireT3InspectionTargets } from './operation-inspection-policy.js'
import { readT3LaunchOrigin, consumeT3LaunchOrigin, type T3LaunchOrigin } from './launch-origin.js'
import { prepareT3PairedLaunchOrigin, consumeT3PairedLaunchOrigin, type T3PairedLaunchOrigin,
  type T3PairedLaunchCommand } from './paired-launch-origin.js'

type Services = T3CredentialServices & { publicOrigin: string; launchParentRunId?: string }
export type T3ActorInitiationReference = Readonly<{
  version: 1; entrypoint: 'mcp' | 'gateway'; actorType: 'user' | 'agent'; actorId: string
  launchOrigin?: T3LaunchOrigin
  pairedLaunchOrigin?: T3PairedLaunchOrigin
}>
type SourceFence = Pick<T3EnvironmentAdmission, 'scope' | 'sourceBinding' | 'authorizationRevision' | 'connectionEpoch'>
export type T3ActorOperationReference = Readonly<{
  version: 1; kind: 'actor'; actor: AuthorizedActionContext; initiation: T3ActorInitiationReference
  target: { executorId: string; environmentId: string; routeKey: string; publicOrigin: string
    sources: readonly SourceFence[] }
  purpose: 'read' | 'command'; operation: T3ActorToolOperation; expiresAt: string
}>
export type T3ActorTargetInput = {
  executorId: string; environmentId: string; targets: readonly ExecutorT3Target[]; purpose?: 'read' | 'command'
  operation: T3ActorToolOperation
  launchCommand?: T3PairedLaunchCommand
  mintPairedOrigin?: boolean
}
const routingSeal = Symbol('nessie.t3.actor-routing-admission')
export type T3ActorRoutingAdmission = Readonly<{
  executorId: string; environmentId: string; routeKey: string; connectionEpoch: string; expiresAt: string
  [routingSeal]: true
}>
type ActorSource = { actor: AuthorizedActionContext; source: T3OperationSourceAccess
  reference: T3ActorOperationReference }
const routingAdmissions = new WeakMap<T3ActorRoutingAdmission, ActorSource>()

/** This list selects scope only. Every target is still resolved by the shared target consumer. */
export const t3ActorTargetScopes = (input: Omit<T3ActorTargetInput, 'operation'>
  & { operation?: T3ActorToolOperation }): readonly T3EnvironmentScope[] => {
  if (input.purpose === 'command' && input.operation?.method === 'orchestration.launchThread') {
    requireT3InspectionTargets(input.environmentId, input.targets)
    return [{ kind: 'environment' }] // Source selection only; normal admission requires the enrolled graph.
  }
  if (input.targets.some(target => target.environmentId && target.environmentId !== input.environmentId)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  for (const target of input.targets) {
    if (target.kind === 'environment' && target.id !== input.environmentId) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    }
    if (target.scope !== 'existing' || target.kind !== 'thread' && target.kind !== 'environment') {
      throw new T3EnvironmentError('T3_ENVIRONMENT_TARGET_AUTHORITY_UNBOUND')
    }
  }
  // The original family result includes siblings and descendants. An exact-thread
  // grant cannot disclose that graph; consume whole-source authority instead.
  if (input.operation?.method === 'orchestration.getThreadFamily'
    || !input.targets.length || input.targets.some(target => target.kind === 'environment')) {
    return [{ kind: 'environment' }]
  }
  return [...new Set(input.targets.map(target => target.id))].sort().map(threadId => ({ kind: 'thread', threadId }))
}
const fence = (admission: T3EnvironmentAdmission): SourceFence => ({ scope: admission.scope,
  sourceBinding: admission.sourceBinding, authorizationRevision: admission.authorizationRevision,
  connectionEpoch: admission.connectionEpoch })
export const matchesT3SourceScope = (left: T3EnvironmentScope, right: T3EnvironmentScope): boolean =>
  left.kind === right.kind && (left.kind !== 'thread' || right.kind === 'thread' && left.threadId === right.threadId)
const denied = (): never => { throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED') }

/** Prepares actual saved human authority before opening the operation transaction. */
const prepareActor = async (services: Services, actor: AuthorizedActionContext, fresh: boolean) => {
  const prepared = await prepareActorHumanAuthority(services.humanAuthority, actor, { fresh })
  if (prepared.decision.status === 'unavailable') throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE')
  if (!prepared.actorContext) return denied()
  if (prepared.actorContext.actor.actorType !== 'user' && prepared.actorContext.actor.actorType !== 'agent') {
    return denied()
  }
  const human = await requireT3EnvironmentHuman(services.prisma, prepared.actorContext)
  return { actor: prepared.actorContext, human }
}

/** Routing admission contains no runtime generation. T07 resolves that through the signed live lane. */
export const admitT3ActorOperationTarget = async (
  services: Services, actor: AuthorizedActionContext, input: T3ActorTargetInput, signal: AbortSignal,
): Promise<T3ActorRoutingAdmission> => admitOperationTarget(services, actor, input, signal, 'mcp')

/** No target effects: only current command/private-owner and whole-source consent. */
export const admitT3ActorInspectionTarget = async (
  services: Services, actor: AuthorizedActionContext, input: T3ActorTargetInput, signal: AbortSignal,
): Promise<T3ActorRoutingAdmission> => admitOperationTarget(services, actor, input, signal, 'mcp', true)

/** Dedicated server UI entrypoint; callers cannot supply an origin in input. */
export const admitT3UiOperationTarget = async (
  services: Services, actor: AuthorizedActionContext, input: T3ActorTargetInput, signal: AbortSignal,
): Promise<T3ActorRoutingAdmission> => admitOperationTarget(services, actor, input, signal, 'gateway')

const admitOperationTarget = async (
  services: Services, actor: AuthorizedActionContext, input: T3ActorTargetInput, signal: AbortSignal,
  entrypoint: T3ActorInitiationReference['entrypoint'],
  inspection = false,
): Promise<T3ActorRoutingAdmission> => {
  signal.throwIfAborted()
  if (entrypoint === 'gateway' && !isT3UiReadActor(actor, input.purpose ?? 'read', input.operation)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  // The paired MCP endpoint admits the credential and selected team before it
  // constructs the actor. Prepare its scoped human receipt here, then bind the
  // exact persisted credential, scope and sponsor in the transaction below.
  const pairedLaunch = actor.actionContext.agentCredentialId && input.purpose === 'command'
    && input.operation.method === 'orchestration.launchThread'
  if (!pairedLaunch) await requireT3EnvironmentHuman(services.prisma, actor)
  const prepared = await prepareActor(services, actor, entrypoint === 'gateway' || input.purpose === 'command')
  if (inspection && (input.operation.method !== 'orchestration.launchThread' || input.purpose !== 'command')) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  if (inspection) requireT3InspectionTargets(input.environmentId, input.targets)
  const scopes: readonly T3EnvironmentScope[] = inspection ? [{ kind: 'environment' }] : t3ActorTargetScopes(input)
  const route = await services.prisma.executorT3Environment.findUnique({ where: {
    executorId_environmentId: { executorId: input.executorId, environmentId: input.environmentId },
  }, select: { routeKey: true } })
  if (!route) throw new T3EnvironmentError('T3_ENVIRONMENT_NOT_FOUND')
  const purpose = input.purpose ?? 'read'
  const admitted = await services.prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [prepared.actor, prepared.human])
    const launchOrigin = purpose === 'command' && input.operation.method === 'orchestration.launchThread'
      ? await readT3LaunchOrigin(tx, prepared.actor, services.launchParentRunId) : undefined
    if (input.operation.method === 'orchestration.launchThread') {
      await requireUnisolatedLaunch(tx, input, input.targets, launchOrigin?.parentRunId,
        input.launchCommand?.input, prepared.actor.tenant.teamId)
    }
    const toolDeadline = await consumeT3ActorToolGrant(tx, prepared.actor, purpose, input.operation, entrypoint)
    const pairedLaunchOrigin = prepared.actor.actionContext.agentCredentialId && input.launchCommand
      ? await prepareT3PairedLaunchOrigin(tx, prepared.actor,
        { executorId: input.executorId, environmentId: input.environmentId },
        input.launchCommand, input.mintPairedOrigin === true)
      : undefined
    const admissions: T3EnvironmentAdmission[] = []
    for (const scope of scopes) admissions.push(await consumeT3EnvironmentScope(tx, prepared.human,
      services.publicOrigin, { routeKey: route.routeKey, expectedEnvironmentId: input.environmentId, scope, purpose }))
    const source = { actor: prepared.human, admissions }
    if (!inspection && input.operation.method !== 'orchestration.launchThread') {
      await consumeT3OperationTargets(tx, source, input.targets)
    }
    return { source, launchOrigin, pairedLaunchOrigin, expiresAt: new Date(Math.min(toolDeadline?.getTime() ?? Infinity,
      ...admissions.map(row => Date.parse(row.expiresAt)))).toISOString() }
  })
  signal.throwIfAborted()
  const first = admitted.source.admissions[0]!
  if (admitted.source.admissions.some(row => row.executorId !== first.executorId
    || row.environmentId !== first.environmentId || row.connectionEpoch !== first.connectionEpoch)) return denied()
  const reference: T3ActorOperationReference = {
    version: 1, kind: 'actor', actor: { ...captureActorAuthorityReference(prepared.actor),
      actionContext: { ...captureActorAuthorityReference(prepared.actor).actionContext,
        ...(prepared.actor.actionContext.agentId ? { agentId: prepared.actor.actionContext.agentId } : {}) } },
    initiation: { version: 1, entrypoint, actorType: prepared.actor.actor.actorType === 'agent' ? 'agent' : 'user',
      actorId: prepared.actor.actor.actorId,
      ...(admitted.launchOrigin ? { launchOrigin: admitted.launchOrigin } : {}),
      ...(admitted.pairedLaunchOrigin ? { pairedLaunchOrigin: admitted.pairedLaunchOrigin } : {}) },
    target: { executorId: first.executorId, environmentId: first.environmentId, routeKey: first.routeKey,
      publicOrigin: services.publicOrigin, sources: admitted.source.admissions.map(fence) },
    purpose, operation: { ...input.operation }, expiresAt: admitted.expiresAt,
  }
  const value = Object.freeze({ executorId: first.executorId, environmentId: first.environmentId,
    routeKey: first.routeKey, connectionEpoch: first.connectionEpoch, expiresAt: admitted.expiresAt,
    [routingSeal]: true as const })
  routingAdmissions.set(value, { actor: prepared.actor, source: admitted.source, reference })
  return value
}

export const actorOperationSource = (routing: T3ActorRoutingAdmission): ActorSource => {
  const source = routingAdmissions.get(routing)
  if (!source || Date.parse(routing.expiresAt) <= Date.now()) return denied()
  return source
}

/** Protected broker reference only. A later reader cannot replace its original actor, source or deadline. */
export const prepareT3ActorReference = async (services: Services, reference: T3ActorOperationReference) => {
  const parsed = AuthorizedActionContextSchema.safeParse(reference.actor)
  if (reference.version !== 1 || reference.kind !== 'actor' || !parsed.success
    || Date.parse(reference.expiresAt) <= Date.now() || !Number.isFinite(Date.parse(reference.expiresAt))
    || reference.target.publicOrigin !== services.publicOrigin
    || reference.initiation.version !== 1 || !['mcp', 'gateway'].includes(reference.initiation.entrypoint)
    || reference.initiation.actorId !== parsed.data.actor.actorId
    || reference.initiation.actorType !== parsed.data.actor.actorType) return denied()
  if (reference.initiation.entrypoint === 'gateway'
    && !isT3UiReadActor(parsed.data, reference.purpose, reference.operation)) {
    return denied()
  }
  return prepareActor(services, parsed.data,
    reference.initiation.entrypoint === 'gateway' || reference.purpose === 'command')
}

export const consumeT3ActorReference = async (
  tx: T3CredentialDb, reference: T3ActorOperationReference, prepared: { actor: AuthorizedActionContext
    human: AuthorizedActionContext },
): Promise<T3OperationSourceAccess> => {
  if (!matchesActorAuthorityReference(reference.actor, prepared.actor)
    || reference.actor.actionContext.agentId !== prepared.actor.actionContext.agentId
    || Date.parse(reference.expiresAt) <= Date.now() || !reference.target.sources.length) return denied()
  await lockT3HumanAuthorityRows(tx, [prepared.actor, prepared.human])
  await consumeT3ActorToolGrant(tx, prepared.actor, reference.purpose, reference.operation,
    reference.initiation.entrypoint)
  if (reference.purpose === 'command' && reference.operation.method === 'orchestration.launchThread') {
    await consumeT3LaunchOrigin(tx, prepared.actor, reference.initiation.launchOrigin)
    if (reference.initiation.pairedLaunchOrigin) {
      await consumeT3PairedLaunchOrigin(tx, prepared.actor, reference.target, reference.initiation.pairedLaunchOrigin)
    }
  }
  const admissions: T3EnvironmentAdmission[] = []
  for (const original of reference.target.sources) {
    const current = await consumeT3EnvironmentScope(tx, prepared.human, reference.target.publicOrigin, {
      routeKey: reference.target.routeKey, expectedEnvironmentId: reference.target.environmentId,
      purpose: reference.purpose, scope: original.scope,
    })
    if (current.executorId !== reference.target.executorId || !matchesT3SourceScope(current.scope, original.scope)
      || current.connectionEpoch !== original.connectionEpoch || current.sourceBinding !== original.sourceBinding
      || current.authorizationRevision !== original.authorizationRevision) {
      return denied()
    }
    admissions.push(current)
  }
  return { actor: prepared.human, admissions }
}
