import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Prisma } from '@prisma/client'
import { withSweepLock, writeAuditEntryInTransaction } from '@nessie/db'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import {
  isFullUoaRole, parseOrganizationId, parseTeamId, parseUserId, UoaSessionIdentitySchema,
  type AuthorizedActionContext, type UoaSessionIdentity,
} from '@nessie/schemas'
import {
  assertExecutorOwnerRenewal, lockExecutorMutation, renewExecutorOwnerInTransaction,
} from '@nessie/executor-manage'
import type { SessionTokenClaims } from '../auth/session.js'
import type { RouteDeps } from '../routes/types.js'
import { createActorContextFromClaims } from './auth.js'
import { executorOwnerGrantDeps } from './executor-owner-grant.js'
import { issueAgentConnectionGrant, revokeAgentConnectionGrants } from './mcp-agent/agent-connection-grant.js'

export type OwnerRecoveryDeps = Pick<RouteDeps, 'prisma' | 'config' | 'uoaAssuranceResolver'>
  & Partial<Pick<RouteDeps, 'realtimeHub' | 'humanAuthority' | 'encryptionKeyRing' | 'executorAuthorityTransport'>>

type Candidate = { id: string; identity: unknown; machineKey: string; generation: string | null }

/** Only the session that just finished login, rotation or team selection can sponsor a repair.
 * Neither a recent heartbeat nor a search through another login's credentials authorizes one. */
const liveSession = async (db: Prisma.TransactionClient, claims: SessionTokenClaims, lock = false) => {
  const identity = claims.uoaIdentity
  if (!identity?.assuranceCredentialId || identity.tokenVersion === null
    || Date.now() >= claims.exp * 1000) return false
  const rows = await db.$queryRaw<{ ok: boolean }[]>`
    SELECT true AS ok FROM auth_sessions s JOIN users u ON u.id = s.user_id
    JOIN refresh_tokens r ON r.session_id = s.id AND r.user_id = u.id
    JOIN uoa_session_credentials f ON f.last_local_token_id = r.id AND f.user_id = u.id
    JOIN uoa_assurance_credentials a ON a.id = f.assurance_credential_id AND a.family_id = f.family_id
    WHERE s.id = ${claims.sid}::uuid AND u.id = ${claims.sub}::uuid AND u.token_version = ${claims.tv ?? 0}
      AND s.revoked_at IS NULL AND r.revoked_at IS NULL AND r.expires_at > now()
      AND f.refresh_token_expires_at > now() AND r.family_id = f.family_id
      AND f.subject = a.subject AND f.organization_id = a.organization_id AND f.team_id = a.team_id
      AND f.token_version = a.token_version AND r.provider_type = 'uoa'
      AND a.id = ${identity.assuranceCredentialId}::uuid AND a.kind = 'session' AND NOT a.all_teams
      AND a.revoked_at IS NULL AND a.expires_at > now() AND a.subject = u.uoa_sub AND a.subject = ${identity.subject}
      AND a.organization_id = ${identity.organizationId} AND a.team_id = ${identity.teamId}
      AND a.token_version = ${identity.tokenVersion}
    ${lock ? Prisma.sql`FOR SHARE OF s, u, r, f, a` : Prisma.empty}`
  return rows.length === 1
}

/** A signed pairing is durable. A revoked computer, invalidated generation or retired computer
 * grant is not. After pruning, only an original sign-in reference (or a pre-generation pairing)
 * is eligible. Never silently reinstate a grant the owner or UOA ended. */
const candidates = async (db: Prisma.TransactionClient, claims: SessionTokenClaims,
  identity: UoaSessionIdentity, target?: string) => db.$queryRaw<Candidate[]>`
  SELECT e.id, e.pairing_uoa_identity AS identity, e.machine_public_key AS "machineKey", o.generation_id AS generation
  FROM executors e
  LEFT JOIN executor_private_session_owners o ON o.executor_id = e.id
  LEFT JOIN uoa_assurance_credentials c ON c.id = CASE
    WHEN pg_input_is_valid(e.pairing_uoa_identity->>'assuranceCredentialId', 'uuid')
    THEN (e.pairing_uoa_identity->>'assuranceCredentialId')::uuid END
  WHERE e.pairing_owner_user_id = ${claims.sub}::uuid AND e.organization_id = ${claims.org}::uuid
    AND e.scope_kind = 'private' AND e.pairing_team_id IN (${claims.team}, ${identity.teamId})
    AND e.removed_at IS NULL AND e.status IN ('online', 'offline', 'draining', 'error')
    AND e.active_connection_epoch > 0 AND e.machine_public_key <> ''
    AND e.last_seen_at >= (now() AT TIME ZONE 'UTC') - interval '1 day'
    AND e.pairing_uoa_identity->>'subject' = ${identity.subject}
    AND e.pairing_uoa_identity->>'organizationId' = ${identity.organizationId}
    AND e.pairing_uoa_identity->>'teamId' = ${identity.teamId}
    AND pg_input_is_valid(e.pairing_uoa_identity->>'assuranceCredentialId', 'uuid')
    AND (o.executor_id IS NULL OR (o.invalidated_at IS NULL AND o.owner_user_id = e.pairing_owner_user_id
      AND o.organization_id = e.organization_id AND o.team_id = ${claims.team}::uuid
      AND o.owner_uoa_subject = ${identity.subject} AND o.external_org_id = ${identity.organizationId}
      AND o.external_team_id = ${identity.teamId}))
    AND ((c.kind = 'session' AND c.revoked_at IS NULL AND c.subject = ${identity.subject}
      AND c.organization_id = ${identity.organizationId} AND c.team_id = ${identity.teamId}
      AND c.token_version::text = e.pairing_uoa_identity->>'tokenVersion')
      OR (c.id IS NULL AND (o.executor_id IS NULL
        OR o.original_assurance_credential_id::text = e.pairing_uoa_identity->>'assuranceCredentialId')))
    ${target ? Prisma.sql`AND e.id = ${target}::uuid FOR UPDATE OF e` : Prisma.sql`ORDER BY e.id LIMIT 32`}`

const install = async (tx: Prisma.TransactionClient, claims: SessionTokenClaims, actor: AuthorizedActionContext,
  before: Candidate, grant: UoaSessionIdentity) => {
  await lockExecutorMutation(tx, before.id)
  const [current] = await candidates(tx, claims, grant, before.id)
  if (!current || before.machineKey !== current.machineKey || before.generation !== current.generation
    || !isDeepStrictEqual(before.identity, current.identity)
    || !await liveSession(tx, claims, true)) return false
  const proof = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM uoa_assurance_credentials WHERE id = ${grant.assuranceCredentialId}::uuid
      AND kind = 'agent_grant' AND NOT all_teams AND NOT team_avatar_upload
      AND subject = ${grant.subject} AND organization_id = ${grant.organizationId}
      AND team_id = ${grant.teamId} AND token_version = ${grant.tokenVersion}
      AND revoked_at IS NULL AND expires_at > now() FOR SHARE`
  if (!proof.length) return false
  if (current.generation) await assertExecutorOwnerRenewal(tx, actor, before.id)
  else {
    // Reuse the future-only enrollment writer. No retained session acquires a new admission.
    await renewExecutorOwnerInTransaction(tx, actor, before.id)
  }
  await tx.executor.update({ where: { id: before.id }, data: { pairingUoaIdentity: grant } })
  await writeAuditEntryInTransaction(tx, { action: 'executor.owner_grant_restored', actorId: claims.sub,
    actorType: 'user', organizationId: claims.org, requestId: actor.actionContext.requestId,
    outcome: 'success', resourceType: 'executor', resourceId: before.id })
  return true
}

/** Best effort after a successful human session. A failure never delays sign-in or downgrades
 * authority to a temporary sign-in. A later successful rotation can retry. */
export async function recoverExecutorOwnerGrants(deps: OwnerRecoveryDeps, claims: SessionTokenClaims) {
  const { prisma, humanAuthority, realtimeHub, encryptionKeyRing } = deps
  const identity = claims.uoaIdentity
  if (!humanAuthority || !realtimeHub?.pool || !encryptionKeyRing || !deps.config.api?.publicUrl
    || claims.providerType !== 'uoa' || !identity?.assuranceCredentialId
    || identity.tokenVersion === null) return
  const grants = executorOwnerGrantDeps({ ...deps, encryptionKeyRing })
  if (!(await candidates(prisma, claims, identity)).length) return
  let restored = false
  await withSweepLock(realtimeHub.pool, `executor-owner-recovery:${claims.sub}:${claims.team}`, async () => {
    const rows = await candidates(prisma, claims, identity)
    if (!rows.length || !await liveSession(prisma, claims)) return
    const { actorContext, decision } = await prepareActorHumanAuthority(humanAuthority,
      createActorContextFromClaims(claims), { fresh: true })
    // Session tokens carry identity. Only the current selected-team role can renew a pairing.
    if (!actorContext || decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || !isFullUoaRole(decision.entitlements.teamRoles[identity.teamId])) return
    for (const row of rows) {
      const saved = UoaSessionIdentitySchema.safeParse(row.identity)
      if (!saved.success || !saved.data.assuranceCredentialId || saved.data.tokenVersion === null
        || saved.data.tokenVersion > identity.tokenVersion!) continue
      let unused: string | undefined
      try {
        const issued = await issueAgentConnectionGrant(prisma, grants, { identity,
          approvalId: `executor-owner:${row.id}:${randomUUID()}`, connectionId: row.id })
        if (!issued?.identity.assuranceCredentialId) continue
        unused = issued.identity.assuranceCredentialId
        if (issued.expiresAt.getTime() > Date.now() && await prisma.$transaction(tx =>
          install(tx, claims, actorContext, row, issued.identity))) {
          unused = undefined
          restored = true
        }
      } catch (error) {
        console.warn('[executor-owner-recovery] grant unavailable',
          { kind: error instanceof Error ? error.name : 'unknown' })
      } finally {
        if (unused) await revokeAgentConnectionGrants(prisma, grants, [unused])
      }
    }
  })
  // A detail page opened while grants were in flight may still be showing Confirm.
  if (restored) await realtimeHub.publishWs([{
    kind: 'user', organizationId: parseOrganizationId(claims.org),
    userId: parseUserId(claims.sub), teamId: parseTeamId(claims.team),
  }], { event: 'executor.inventory.changed', data: {} })
}

export function onComputerOwnerSession(deps: OwnerRecoveryDeps, claims: SessionTokenClaims) {
  void recoverExecutorOwnerGrants(deps, claims).catch((error: unknown) => {
    console.warn('[executor-owner-recovery] deferred', { kind: error instanceof Error ? error.name : 'unknown' })
  })
}
