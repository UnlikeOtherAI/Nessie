import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { selectedTeamIdOf } from './team-scope.js'
import type { AuthorizedActionContext } from '@nessie/schemas'

export const EXPLICIT_START_DELIVERY = 'explicit_human_start'

export class ManualStartAuthorityError extends Error {
  readonly code = 'MANUAL_START_AUTHORITY_REQUIRED'
  readonly statusCode = 403
  constructor() { super('Sign in and select the team again to start this work.') }
}

type ManualStartTarget =
  | { agentId: string; workflowInstallationId?: never }
  | { agentId?: never; workflowInstallationId: string }

/**
 * Call inside the same transaction that admits and persists the root launch.
 * The caller supplies an action key after checking the target's entitlement.
 * This receipt records who started the action. It grants no execution access.
 */
export const recordManualStartDelivery = async (
  tx: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  target: ManualStartTarget,
  input: {
    kind: string
    actionKey: string
    subjectId: string
    binding?: Prisma.InputJsonObject
  },
) => {
  if (actor.actor.actorType !== 'user') throw new Error('A manual start requires a human actor')

  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const actorId = actor.actor.actorId
  const identity = actor.actionContext.uoaIdentity
  // Chat ingress verifies the addressed personal agent's principal before supplying this binding.
  const chatPrincipal = input.kind === 'conversation_message' ? input.binding?.principalUserId : undefined
  const effectiveUserId = actor.actionContext.effectiveUserId
  if ((effectiveUserId && effectiveUserId !== actorId && effectiveUserId !== chatPrincipal)
    || (actor.actionContext.teamId && actor.actionContext.teamId !== teamId)
    || (identity && (!identity.assuranceCredentialId || identity.tokenVersion == null))) {
    throw new ManualStartAuthorityError()
  }
  if (input.binding?.uoaSubject != null && input.binding.uoaSubject !== identity?.subject) {
    throw new ManualStartAuthorityError()
  }
  const dedupeKey = createHash('sha256').update(JSON.stringify([
    organizationId, teamId, actorId, target.agentId ?? null, target.workflowInstallationId ?? null,
    input.kind, input.subjectId, input.actionKey,
  ])).digest('hex')
  const triggerId = `${dedupeKey.slice(0, 8)}-${dedupeKey.slice(8, 12)}-8${dedupeKey.slice(13, 16)}-a${dedupeKey.slice(17, 20)}-${dedupeKey.slice(20, 32)}`
  await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(
    hashtextextended(${`manual-start:${dedupeKey}`}, 0)
  )`
  // A local actor id has meaning only in its original organisation and team.
  // Lock the references through this transaction, including when replaying.
  const source = await tx.$queryRaw<{ id: string }[]>`
    SELECT person.id FROM users person
    JOIN organizations org ON org.id = ${organizationId}::uuid
    JOIN teams team ON team.id = ${teamId}::uuid
    JOIN projects project ON project.id = team.project_id AND project.organization_id = org.id
    WHERE person.id = ${actorId}::uuid
      AND NOT team.system_managed
      AND ((org.external_org_id IS NULL AND person.uoa_sub IS NULL
        AND team.external_team_id IS NULL AND team.external_org_id IS NULL AND ${identity?.subject ?? null}::text IS NULL)
        OR (person.uoa_sub = ${identity?.subject ?? null} AND org.external_org_id = ${identity?.organizationId ?? null}
          AND team.external_org_id = org.external_org_id AND team.external_team_id = ${identity?.teamId ?? null}
          AND EXISTS (
            SELECT 1 FROM uoa_assurance_credentials proof
            WHERE proof.id = ${identity?.assuranceCredentialId ?? null}::uuid AND proof.subject = person.uoa_sub
              AND proof.token_version = ${identity?.tokenVersion ?? null}::int
              AND proof.revoked_at IS NULL AND proof.expires_at > clock_timestamp()
              AND ((proof.kind = 'agent_grant' AND proof.all_teams)
                OR (proof.organization_id = org.external_org_id AND proof.team_id = team.external_team_id))
            FOR SHARE OF proof
          )))
    FOR SHARE OF person, team, org, project
  `
  if (!source.length) throw new ManualStartAuthorityError()
  const existing = await tx.agentTriggerDelivery.findUnique({
    where: { triggerId_dedupeKey: { triggerId, dedupeKey } },
    select: { id: true, triggerId: true, payload: true },
  })
  if (existing) {
    const payload = existing.payload
    if (identity && (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || payload.uoaSubject !== identity.subject)) throw new ManualStartAuthorityError()
    return { triggerId: existing.triggerId, triggerDeliveryId: existing.id, replay: true }
  }

  const now = new Date()
  const trigger = await tx.agentTrigger.create({
    data: {
      ...target,
      id: triggerId,
      enabled: false,
      status: 'paused',
      type: 'manual',
      lastFiredAt: now,
    },
    select: { id: true },
  })
  const delivery = await tx.agentTriggerDelivery.create({
    data: {
      triggerId: trigger.id,
      dedupeKey,
      source: EXPLICIT_START_DELIVERY,
      status: 'delivered',
      deliveredAt: now,
      payload: { ...input.binding, kind: input.kind, subjectId: input.subjectId, actorId, organizationId, teamId,
        ...(identity ? { uoaSubject: identity.subject } : {}) },
    },
    select: { id: true },
  })
  return { triggerId: trigger.id, triggerDeliveryId: delivery.id, replay: false }
}
