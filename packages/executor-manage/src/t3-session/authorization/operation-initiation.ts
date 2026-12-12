import type { AuthorizedActionContext } from '@nessie/schemas'
import { matchesCapturedHumanAuthority } from '@nessie/runtime'
import type { Threads } from '@nessie/t3-session-source/engine'
import { captureT3CredentialReference, type T3AuthenticatedCredential,
  type T3CredentialReference } from './credential-access.js'
import { requireT3EnvironmentHuman, type T3EnvironmentDb } from './human.js'
import { T3EnvironmentError } from './errors.js'

const initiationSeal = Symbol('nessie.t3.operation-initiation')
export type T3ThreadManagementProvenance = Threads.ThreadManagementProvenance
/** Protected relay metadata only. Never accepted from RPC/HTTP/tool arguments. */
export type T3InitiationReference = Readonly<{
  version: 1; entrypoint: 'gateway' | 'mcp'; actorType: 'user' | 'agent'; actorId: string
  credential: T3CredentialReference
}>
export type T3OperationInitiation = Readonly<{
  provenance: T3ThreadManagementProvenance; [initiationSeal]: true
}>
const initiations = new WeakMap<T3OperationInitiation, T3InitiationReference>()
const snapshot = (reference: T3InitiationReference): T3InitiationReference => structuredClone(reference)

const issue = (reference: T3InitiationReference): T3OperationInitiation => {
  const value: T3OperationInitiation = Object.freeze({ [initiationSeal]: true as const,
    provenance: Object.freeze({ createdBy: reference.actorType,
      creationSource: reference.entrypoint === 'gateway' ? 'web' : 'mcp' }) })
  initiations.set(value, snapshot(reference))
  return value
}

/** Called by the authenticated original client ingress, never the general broker. */
export const createT3GatewayInitiation = (credential: T3AuthenticatedCredential): T3OperationInitiation => {
  const reference = captureT3CredentialReference(credential)
  if (credential.actor.actor.actorType !== 'user') throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  return issue({ version: 1, entrypoint: 'gateway', actorType: 'user',
    actorId: credential.actor.actor.actorId, credential: reference })
}

/** The tool ingress supplies its actual authorized action, before human derivation loses its actor kind. */
export const createT3McpInitiation = async (
  db: T3EnvironmentDb, actor: AuthorizedActionContext, credential: T3AuthenticatedCredential,
): Promise<T3OperationInitiation> => {
  const reference = captureT3CredentialReference(credential)
  if (actor.actor.actorType !== 'user' && actor.actor.actorType !== 'agent') {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const human = await requireT3EnvironmentHuman(db, actor, true)
  if (!matchesCapturedHumanAuthority(reference.humanAuthority, human)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  return issue({ version: 1, entrypoint: 'mcp', actorType: actor.actor.actorType,
    actorId: actor.actor.actorId, credential: reference })
}

export const captureT3InitiationReference = (initiation: T3OperationInitiation): T3InitiationReference => {
  const reference = initiations.get(initiation)
  if (!reference) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  return snapshot(reference)
}

/** Only a protected broker record may call this, after refreshing its actual credential. */
export const restoreT3OperationInitiation = (
  reference: T3InitiationReference, credential: T3AuthenticatedCredential,
): T3OperationInitiation => {
  const current = captureT3CredentialReference(credential)
  if (reference.version !== 1 || !['gateway', 'mcp'].includes(reference.entrypoint)
    || !['user', 'agent'].includes(reference.actorType) || !reference.actorId
    || (reference.entrypoint === 'gateway' && (reference.actorType !== 'user'
      || reference.actorId !== credential.actor.actor.actorId))
    || reference.credential.familyId !== current.familyId
    || reference.credential.credentialId !== current.credentialId || reference.credential.kind !== current.kind
    || !matchesCapturedHumanAuthority(reference.credential.humanAuthority, credential.actor)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  return issue(reference)
}

export const consumeT3OperationInitiation = (
  initiation: T3OperationInitiation, credential: T3AuthenticatedCredential,
): T3InitiationReference => {
  const reference = captureT3InitiationReference(initiation)
  restoreT3OperationInitiation(reference, credential)
  return reference
}
