import { Prisma } from '@prisma/client'
import { IndependentRunAdmissionError, lockRunTriggerContributors, resolveChannelOwningTeamId } from '@nessie/db'
import { matchesActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import type { T3CredentialDb } from './credential-store.js'
import { T3EnvironmentError } from './errors.js'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'

export type T3LaunchOrigin = Readonly<{
  parentRunId: string
  parentTriggerId: string
  parentDeliveryId: string
  rootTriggerId: string
  rootDeliveryId: string
  responsibleSubject: string
}>

const denied = (): never => { throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED') }

/** Only a worker-owned run ID can select this parent. A paired call has its
 * own human credential and must never pick a worker's Trigger occurrence. */
export const readT3LaunchOrigin = async (
  tx: T3CredentialDb, actor: AuthorizedActionContext, parentRunId: string | undefined,
): Promise<T3LaunchOrigin | undefined> => {
  if (actor.actionContext.agentCredentialId) {
    if (parentRunId || actor.actor.actorType !== 'user') return denied()
    return undefined
  }
  if (!parentRunId || !actor.actionContext.agentId || !actor.tenant.teamId) return denied()
  const run = await tx.run.findUnique({ where: { id: parentRunId }, select: {
    agentId: true, authorizationOrigin: true, authorityCapturePending: true,
    thread: { select: { channel: { select: { id: true, organizationId: true } } } },
  } })
  if (!run || run.authorityCapturePending || run.agentId !== actor.actionContext.agentId
    || run.thread.channel.organizationId !== actor.tenant.organizationId
    || !matchesActorAuthorityReference(run.authorizationOrigin, actor)) return denied()
  const channel = run.thread.channel
  if (await resolveChannelOwningTeamId(tx, { channelId: channel.id, organizationId: channel.organizationId })
    !== actor.tenant.teamId) return denied()

  const [origin] = await tx.$queryRaw<T3LaunchOrigin[]>(Prisma.sql`
    SELECT r.id AS "parentRunId", parent.trigger_id AS "parentTriggerId", parent.id AS "parentDeliveryId",
      root.trigger_id AS "rootTriggerId", root.id AS "rootDeliveryId",
      COALESCE(lineage->>'responsibleSubject', CASE WHEN parent.source = 'explicit_human_start'
        THEN nested_explicit_start_subject(parent.payload, org.id, ${actor.tenant.teamId}::uuid)
        ELSE nested_launch_subject(r.authorization_origin, org.external_org_id IS NULL)
      END) AS "responsibleSubject"
    FROM runs r
    JOIN independent_run_admission_receipts proof ON proof.run_id = r.id AND proof.verified
    JOIN organizations org ON org.id = ${actor.tenant.organizationId}::uuid
    CROSS JOIN LATERAL (SELECT proof.nested_lineage AS lineage) saved
    JOIN agent_trigger_deliveries parent ON parent.id = COALESCE((lineage->>'deliveryId')::uuid, r.trigger_delivery_id)
    JOIN agent_trigger_deliveries root ON root.id = COALESCE((lineage->>'rootDeliveryId')::uuid, parent.id)
    WHERE r.id = ${parentRunId}::uuid AND launch_run_contributors_current(r.id)
      AND launch_delivery_is_current(root.id, root.trigger_id)
  `)
  if (!origin?.responsibleSubject) return denied()
  return origin
}

export const consumeT3LaunchOrigin = async (
  tx: T3CredentialDb, actor: AuthorizedActionContext, saved: T3LaunchOrigin | undefined,
): Promise<void> => {
  if (saved) {
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM agent_triggers WHERE id = ${saved.rootTriggerId}::uuid FOR NO KEY UPDATE
    `)
    try { await lockRunTriggerContributors(tx, saved.parentRunId) } catch (error) {
      if (error instanceof IndependentRunAdmissionError) return denied()
      throw error
    }
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM agent_trigger_deliveries
      WHERE id IN (${saved.rootDeliveryId}::uuid, ${saved.parentDeliveryId}::uuid)
      ORDER BY id FOR SHARE
    `)
  }
  const current = await readT3LaunchOrigin(tx, actor, saved?.parentRunId)
  if (canonicalExecutorJson(current ?? null) !== canonicalExecutorJson(saved ?? null)) return denied()
}
