import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { buildVisibleAgentWhere, channelInTeamWhere, recordManualStartDelivery } from '@nessie/db'
import { AgentIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { consumeCodingSessionActorGrant, readCodingSessionActorGrantStatus } from '../../coding-session-actor-grants.js'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'
import type { T3CredentialDb } from './credential-store.js'
import { T3EnvironmentError } from './errors.js'

export type T3PairedLaunchTarget = { executorId: string; environmentId: string }
export type T3PairedLaunchOrigin = Readonly<{
  grantId: string; commandId: string; triggerId: string; deliveryId: string; requestDigest: string
}>
export type T3PairedLaunchCommand = { commandId: string; input: unknown }
const operation = { method: 'orchestration.launchThread', scope: 'coding_sessions_execute' } as const
const denied = (): never => { throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED') }
const subjectOf = (actor: AuthorizedActionContext) => actor.actionContext.uoaIdentity?.subject ?? null
export const t3PairedLaunchInputDigest = (input: unknown) => createHash('sha256').update(canonicalExecutorJson(input)).digest('hex')

const sponsorContext = (actor: AuthorizedActionContext, agentId: string): AuthorizedActionContext => {
  const actionContext = { ...actor.actionContext, agentId: AgentIdSchema.parse(agentId) }
  delete actionContext.agentCredentialId
  return { ...actor, actionContext }
}

const sponsorWhere = (actor: AuthorizedActionContext): Prisma.AgentWhereInput => {
  const teamId = actor.tenant.teamId
  if (!teamId) return denied()
  return { AND: [
    buildVisibleAgentWhere({ organizationId: actor.tenant.organizationId, teamId,
      userId: actor.actor.actorId, uoaMembershipVerified: subjectOf(actor) !== null }),
    { bindings: { some: { channel: { organizationId: actor.tenant.organizationId, deletedAt: null,
      ...channelInTeamWhere(teamId),
      OR: [{ visibility: 'public' }, { members: { some: { userId: actor.actor.actorId } } }],
    } } } },
  ] }
}

export const listT3LaunchSponsors = async (tx: T3CredentialDb, actor: AuthorizedActionContext) => {
  const candidates = await tx.agent.findMany({ where: sponsorWhere(actor),
    select: { id: true, name: true }, take: 100, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
  const eligible = await Promise.all(candidates.map(async agent =>
    await readCodingSessionActorGrantStatus(tx, sponsorContext(actor, agent.id), operation) ? agent : null))
  return eligible.filter(agent => agent !== null)
}

export const consumeT3LaunchSponsor = async (tx: T3CredentialDb, actor: AuthorizedActionContext, agentId: string) => {
  await consumeCodingSessionActorGrant(tx, sponsorContext(actor, agentId), operation)
  const sponsor = await tx.agent.findFirst({ where: { ...sponsorWhere(actor), id: agentId }, select: { id: true } })
  if (!sponsor) return denied()
}

export const readT3PairedLaunchGrant = async (
  tx: T3CredentialDb, actor: AuthorizedActionContext, target: T3PairedLaunchTarget, grantId?: string,
) => {
  const credentialId = actor.actionContext.agentCredentialId, teamId = actor.tenant.teamId
  if (!credentialId || !teamId || actor.actor.actorType !== 'user') return denied()
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM t3_paired_launch_grants
    WHERE credential_id = ${credentialId}::uuid AND team_id = ${teamId}::uuid
      AND executor_id = ${target.executorId}::uuid AND environment_id = ${target.environmentId}
      AND revoked_at IS NULL FOR SHARE
  `)
  const grant = await tx.t3PairedLaunchGrant.findFirst({ where: {
    credentialId, teamId, executorId: target.executorId, environmentId: target.environmentId,
    revokedAt: null, reviewerId: actor.actor.actorId, reviewerSubject: subjectOf(actor),
  } })
  if (!grant || grantId && grant.id !== grantId) return denied()
  await consumeT3LaunchSponsor(tx, actor, grant.agentId)
  return grant
}

export const prepareT3PairedLaunchOrigin = async (
  tx: T3CredentialDb, actor: AuthorizedActionContext, target: T3PairedLaunchTarget, command: T3PairedLaunchCommand,
  mint: boolean,
): Promise<T3PairedLaunchOrigin | undefined> => {
  if (!mint) {
    const existingOcc = await tx.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: 't3_paired_launch_occurrence',
          scopeId: `${target.executorId}:${target.environmentId}`,
          operationKey: command.commandId,
        },
      },
      select: { status: true },
    })
    if (!existingOcc?.status) return undefined
    const matchingGrant = await tx.t3PairedLaunchGrant.findFirst({
      where: {
        id: existingOcc.status,
        credentialId: actor.actionContext.agentCredentialId!,
        teamId: actor.tenant.teamId!,
      },
      select: { id: true },
    })
    if (!matchingGrant) return undefined
  }
  const grant = await readT3PairedLaunchGrant(tx, actor, target)
  const commandId = command.commandId
  const requestDigest = t3PairedLaunchInputDigest(command.input)
  const receiptKey = {
    scopeKind_scopeId_operationKey: {
      scopeKind: 't3_paired_launch_occurrence',
      scopeId: `${target.executorId}:${target.environmentId}`,
      operationKey: commandId,
    },
  }
  const existing = await tx.operationReceipt.findUnique({ where: receiptKey })
  if (existing) {
    const payload = (existing.payload && typeof existing.payload === 'object' && !Array.isArray(existing.payload))
      ? existing.payload as Record<string, unknown> : {}
    if (existing.status !== grant.id || existing.inputHash !== requestDigest || !existing.id || typeof payload.triggerId !== 'string') {
      return denied()
    }
    return {
      grantId: grant.id, commandId, triggerId: payload.triggerId, deliveryId: existing.id, requestDigest,
    }
  }
  if (!mint) return denied()
  const receipt = await recordManualStartDelivery(tx, actor, { agentId: grant.agentId }, {
    kind: 'paired_t3_launch', subjectId: target.environmentId, actionKey: JSON.stringify([grant.id, commandId]),
    binding: { grantId: grant.id, credentialId: grant.credentialId, executorId: target.executorId, requestDigest },
  })
  const row = await tx.operationReceipt.upsert({
    where: receiptKey,
    update: {},
    create: {
      scopeKind: 't3_paired_launch_occurrence',
      scopeId: `${target.executorId}:${target.environmentId}`,
      operationKey: commandId,
      id: receipt.triggerDeliveryId,
      inputHash: requestDigest,
      status: grant.id,
      payload: {
        grantId: grant.id,
        executorId: target.executorId,
        environmentId: target.environmentId,
        triggerId: receipt.triggerId,
      },
    },
  })
  const rowPayload = (row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload))
    ? row.payload as Record<string, unknown> : {}
  if (row.status !== grant.id || row.inputHash !== requestDigest || !row.id || typeof rowPayload.triggerId !== 'string') {
    return denied()
  }
  return { grantId: grant.id, commandId, triggerId: rowPayload.triggerId, deliveryId: row.id, requestDigest }
}

export const consumeT3PairedLaunchOrigin = async (
  tx: T3CredentialDb, actor: AuthorizedActionContext, target: T3PairedLaunchTarget, origin: T3PairedLaunchOrigin,
) => {
  const grant = await readT3PairedLaunchGrant(tx, actor, target, origin.grantId)
  const scopeId = `${grant.executorId}:${grant.environmentId}`
  const [result] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT delivery.id FROM operation_receipts occurrence
    JOIN agent_trigger_deliveries delivery ON delivery.id = occurrence.id
    JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
    WHERE occurrence.scope_kind = 't3_paired_launch_occurrence'
      AND occurrence.scope_id = ${scopeId}
      AND occurrence.operation_key = ${origin.commandId}
      AND occurrence.status = ${grant.id}
      AND occurrence.id = ${origin.deliveryId}::uuid AND trigger.id = ${origin.triggerId}::uuid
      AND occurrence.input_hash = ${origin.requestDigest}
      AND trigger.agent_id = ${grant.agentId}::uuid AND delivery.source = 'explicit_human_start'
      AND delivery.payload->>'kind' = 'paired_t3_launch' AND delivery.payload->>'grantId' = ${grant.id}
      AND delivery.payload->>'actorId' = ${grant.reviewerId} AND delivery.payload->>'teamId' = ${grant.teamId}
      AND delivery.payload->>'uoaSubject' IS NOT DISTINCT FROM ${grant.reviewerSubject}::text
      AND delivery.payload->>'credentialId' = ${grant.credentialId}
      AND delivery.payload->>'executorId' = ${grant.executorId} AND delivery.payload->>'subjectId' = ${grant.environmentId}
      AND delivery.payload->>'requestDigest' = ${origin.requestDigest}
      AND launch_delivery_is_current(delivery.id, trigger.id)
    FOR SHARE OF delivery, trigger
  `)
  if (!result) return denied()
}
