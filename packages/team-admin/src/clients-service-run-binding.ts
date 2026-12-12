import type { Prisma } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import { CLIENTS_SERVICE_PURPOSE, type AuthorizedActionContext } from '@nessie/schemas'
import { ResumeRollback } from './run-checkpoint-claim.js'
import { resolveRunTriggerDelivery } from './run-trigger-lineage.js'

/** A checkpoint transfers only the live service bound to its original occurrence. */
export const transferClientsServiceRunBinding = async (
  tx: Prisma.TransactionClient,
  input: { actor: AuthorizedActionContext; organizationId: string; agentId: string; threadId: string;
    runId: string; continuationId: string },
): Promise<string | undefined> => {
  const { actionContext, tenant } = input.actor
  if (actionContext.purpose !== CLIENTS_SERVICE_PURPOSE) return undefined
  const binding = await resolveRunTriggerDelivery(tx, input)
  const [delivery, request] = await Promise.all([
    binding ? tx.agentTriggerDelivery.findFirst({ where: { id: binding.triggerDeliveryId, triggerId: binding.triggerId,
      source: CLIENTS_SERVICE_PURPOSE, status: 'delivered' }, select: { payload: true, dedupeKey: true } }) : null,
    tx.commsServiceRequest.findFirst({
      where: { runId: input.runId, status: 'running', organizationId: input.organizationId, agentId: input.agentId },
      select: { id: true, endpointId: true, teamId: true },
    }),
  ])
  if (!request || !actionContext.effectiveUserId || tenant.teamId !== request.teamId
    || !delivery || !isJsonRecord(delivery.payload) || delivery.dedupeKey !== `service:${request.id}`
    || delivery.payload.serviceRequestId !== request.id || delivery.payload.endpointId !== request.endpointId
    || delivery.payload.organizationId !== input.organizationId || delivery.payload.teamId !== request.teamId
    || delivery.payload.actorId !== actionContext.effectiveUserId
    || delivery.payload.uoaSubject !== (actionContext.uoaIdentity?.subject ?? null)) {
    throw new ResumeRollback('invalid_resume_state')
  }
  const transferred = await tx.commsServiceRequest.updateMany({
    where: { id: request.id, runId: input.runId, status: 'running' }, data: { runId: input.continuationId },
  })
  if (transferred.count !== 1) throw new ResumeRollback('invalid_resume_state')
  return request.id
}