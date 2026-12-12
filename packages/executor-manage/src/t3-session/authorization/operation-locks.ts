import { Prisma } from '@prisma/client'
import type { T3CredentialDb } from './credential-store.js'
import { captureT3OperationReference, type T3OperationAdmission } from './operation-admission.js'
import { T3EnvironmentError } from './errors.js'
import { lockT3HumanAuthorityRows } from './authority-locks.js'
import { consumeT3ActorToolGrant } from './actor-tool-grant.js'
import { codingSessionActorGrantKeys } from '../../coding-session-actor-grants.js'
import { acquireAgentToolPolicyLock } from '@nessie/runtime'
import { consumeT3LaunchOrigin } from './launch-origin.js'
import { consumeT3PairedLaunchOrigin } from './paired-launch-origin.js'

const locked = new WeakMap<object, Set<T3OperationAdmission>>()

/** Call before the executor/daemon/source lock, including signed batches. These
 * are actual captured authority rows, never caller-supplied lock names or grants.
 */
export const lockT3OperationAdmissions = async (
  tx: T3CredentialDb, admissions: readonly T3OperationAdmission[],
): Promise<void> => {
  if (admissions.length > 64) throw new T3EnvironmentError('T3_ENVIRONMENT_REQUEST_INVALID')
  const references = admissions.map(admission => {
    const reference = captureT3OperationReference(admission)
    if (Date.parse(admission.deadline) <= Date.now()) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
    return reference
  })
  const previous = locked.get(tx)
  if (previous) {
    if (admissions.some(admission => !previous.has(admission))) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
    }
    return
  }
  // Register immediately: concurrent calls or later batch expansion cannot acquire out-of-order locks.
  locked.set(tx, new Set())
  await lockT3HumanAuthorityRows(tx, admissions.map(admission => admission.actor))
  const agents = new Set<string>(), credentials = new Set<string>(), families = new Set<string>()
  const teams = new Map<string, string>()
  for (const reference of references) {
    if (reference.kind !== 'actor') { families.add(reference.familyId); continue }
    const actor = reference.actor
    if (actor.actionContext.agentCredentialId) {
      credentials.add(actor.actionContext.agentCredentialId)
      if (actor.tenant.teamId) teams.set(`${actor.actionContext.agentCredentialId}/${actor.tenant.teamId}`, actor.tenant.teamId)
    } else {
      const agentId = actor.actor.actorType === 'agent' ? actor.actor.actorId : actor.actionContext.agentId
      if (agentId) agents.add(agentId)
    }
  }
  for (const id of [...agents].sort()) {
    await acquireAgentToolPolicyLock(tx, id)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM agents WHERE id = ${id}::uuid FOR SHARE`)
  }
  const registry = references.flatMap(reference => {
    if (reference.kind !== 'actor' || reference.initiation.entrypoint === 'gateway'
      || reference.actor.actionContext.agentCredentialId) return []
    const keys = codingSessionActorGrantKeys({ ...reference.operation,
      scope: reference.purpose === 'command' ? 'coding_sessions_execute' : 'coding_sessions_read' })
    if (!keys) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    return [Prisma.sql`(organization_id = ${reference.actor.tenant.organizationId}::uuid
      AND tool_id IN (${Prisma.join(keys)}))`]
  })
  if (registry.length) await tx.$queryRaw(Prisma.sql`
    SELECT id FROM tool_registry_entries WHERE scope_key = 'builtin' AND (${Prisma.join(registry, ' OR ')})
    ORDER BY id FOR SHARE
  `)
  for (const id of [...credentials].sort()) {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM agent_access_credentials WHERE id = ${id}::uuid FOR SHARE`)
  }
  for (const [key, teamId] of [...teams].sort(([a], [b]) => a.localeCompare(b))) {
    const credentialId = key.slice(0, key.indexOf('/'))
    await tx.$queryRaw(Prisma.sql`SELECT team_id FROM agent_access_credential_teams
      WHERE credential_id = ${credentialId}::uuid AND team_id = ${teamId}::uuid FOR SHARE`)
  }
  // Invoke the canonical grant consumer before executor locks. Later consumption
  // reacquires only these already-held rows and repeats the persisted predicate.
  for (const reference of references) if (reference.kind === 'actor') {
    await consumeT3ActorToolGrant(
      tx, reference.actor, reference.purpose, reference.operation, reference.initiation.entrypoint,
    )
  }
  const launches = references.flatMap(reference => reference.kind === 'actor' && reference.initiation.launchOrigin
    ? [{ actor: reference.actor, origin: reference.initiation.launchOrigin }] : [])
  launches.sort((a, b) => a.origin.rootTriggerId.localeCompare(b.origin.rootTriggerId)
    || a.origin.parentRunId.localeCompare(b.origin.parentRunId))
  for (const { actor, origin } of launches) await consumeT3LaunchOrigin(tx, actor, origin)
  const paired = references.flatMap(reference => reference.kind === 'actor' && reference.initiation.pairedLaunchOrigin
    ? [{ ...reference, origin: reference.initiation.pairedLaunchOrigin }] : [])
  paired.sort((a, b) => a.origin.grantId.localeCompare(b.origin.grantId))
  for (const { actor, target, origin } of paired) await consumeT3PairedLaunchOrigin(tx, actor, target, origin)
  for (const id of [...families].sort()) {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_t3_credential_families WHERE id = ${id}::uuid FOR UPDATE`)
  }
  locked.set(tx, new Set(admissions))
}

export const requireT3OperationLocks = (tx: T3CredentialDb, admission: T3OperationAdmission): void => {
  if (!locked.get(tx)?.has(admission)) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
}
