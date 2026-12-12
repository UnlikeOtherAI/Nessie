import { Prisma } from '@prisma/client'
import { UoaSessionIdentitySchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { T3CredentialDb } from './credential-store.js'
import { T3EnvironmentError } from './errors.js'
import { consumeCodingSessionActorGrant, readCodingSessionActorGrantStatus,
  type CodingSessionActorGrantInput } from '../../coding-session-actor-grants.js'
import { isT3UiReadActor } from './ui-read-policy.js'

export type T3ActorToolOperation = Omit<CodingSessionActorGrantInput, 'scope'>
const grantInput = (purpose: 'read' | 'command', operation: T3ActorToolOperation): CodingSessionActorGrantInput => ({
  ...operation, scope: purpose === 'command' ? 'coding_sessions_execute' : 'coding_sessions_read',
})

/** Existing MCP product grants only. Human/source authority is consumed separately
 * by the same operation transaction; an MCP scope never widens its selected team.
 */
export const consumeT3ActorToolGrant = async (
  tx: T3CredentialDb, actor: AuthorizedActionContext, purpose: 'read' | 'command',
  operation: T3ActorToolOperation,
  entrypoint: 'mcp' | 'gateway' = 'mcp',
): Promise<Date | null> => {
  if (entrypoint === 'gateway') {
    if (!isT3UiReadActor(actor, purpose, operation)) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    return null // UI human/source authority has no separate persisted agent tool grant.
  }
  const credentialId = actor.actionContext.agentCredentialId
  if (!credentialId) return consumeCodingSessionActorGrant(tx, actor, grantInput(purpose, operation))
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM agent_access_credentials WHERE id = ${credentialId}::uuid FOR SHARE
  `)
  if (actor.tenant.teamId) await tx.$queryRaw(Prisma.sql`
    SELECT team_id FROM agent_access_credential_teams
    WHERE credential_id = ${credentialId}::uuid AND team_id = ${actor.tenant.teamId}::uuid FOR SHARE
  `)
  const deadline = await readExternalGrant(tx, actor, purpose)
  if (!deadline) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  return deadline
}

/** Negative-only liveness; no locks and no receipt. Caller must still reconsume. */
export const readT3ActorToolGrantStatus = async (
  tx: T3CredentialDb, actor: AuthorizedActionContext, purpose: 'read' | 'command', operation: T3ActorToolOperation,
  entrypoint: 'mcp' | 'gateway' = 'mcp',
): Promise<{ current: boolean; expiresAt: Date | null }> => {
  if (entrypoint === 'gateway') return { current: isT3UiReadActor(actor, purpose, operation), expiresAt: null }
  if (!actor.actionContext.agentCredentialId) return {
    current: await readCodingSessionActorGrantStatus(tx, actor, grantInput(purpose, operation)), expiresAt: null,
  }
  const expiresAt = await readExternalGrant(tx, actor, purpose)
  return { current: expiresAt !== null, expiresAt }
}

const readExternalGrant = async (
  tx: T3CredentialDb, actor: AuthorizedActionContext, purpose: 'read' | 'command',
): Promise<Date | null> => {
  const credentialId = actor.actionContext.agentCredentialId!
  const row = await tx.agentAccessCredential.findUnique({ where: { id: credentialId },
    select: { organizationId: true, userId: true, teamId: true, uoaIdentity: true, tokenVersion: true,
      scopes: true, accessScopes: true, expiresAt: true, accessExpiresAt: true, revokedAt: true,
      user: { select: { tokenVersion: true } } } })
  const now = Date.now()
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  const scope = purpose === 'command' ? 'coding_sessions_execute' : 'coding_sessions_read'
  if (!row || !actor.tenant.teamId || row.revokedAt || row.expiresAt.getTime() <= now
    || row.accessExpiresAt && row.accessExpiresAt.getTime() <= now
    || row.organizationId !== actor.tenant.organizationId || row.userId !== userId
    || row.tokenVersion !== row.user.tokenVersion || !row.scopes.includes(scope)
    || row.accessScopes?.length && !row.accessScopes.includes(scope)) {
    return null
  }
  let identity = row.uoaIdentity
  if (row.teamId !== actor.tenant.teamId) {
    const team = await tx.agentAccessCredentialTeam.findUnique({
      where: { credentialId_teamId: { credentialId, teamId: actor.tenant.teamId } },
      select: { uoaIdentity: true },
    })
    if (!team) return null
    identity = team.uoaIdentity
  }
  const original = UoaSessionIdentitySchema.safeParse(identity)
  const current = actor.actionContext.uoaIdentity
  if (current ? !original.success || original.data.subject !== current.subject
    || original.data.organizationId !== current.organizationId || original.data.teamId !== current.teamId
    || original.data.tokenVersion !== current.tokenVersion
    || original.data.assuranceCredentialId !== current.assuranceCredentialId : identity !== null) {
    return null
  }
  return new Date(Math.min(row.expiresAt.getTime(), row.accessExpiresAt?.getTime() ?? Infinity))
}
