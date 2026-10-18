import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { consumePrivateTicketOwnerGrant, isJsonRecord, preparePrivateTicketOwnerGrant,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { isAdminRole, ScheduledTriggerLaunchOriginSchema } from '@nessie/schemas'
import { canMemberEditProjectBoards } from '@nessie/team-admin'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import { TriggerLaunchOriginError } from './trigger-origin.js'
import type { TicketWorkTrigger } from './ticket-work-seam.js'

const denied = () => new TriggerLaunchOriginError('uoa_identity_unverifiable',
  'this ticket work has no current original authorizer proof')

/** Network admission happens before the delivery transaction takes product locks. */
export const prepareTicketWorkOwner = async (
  prisma: PrismaClient, input: { trigger: TicketWorkTrigger; workId?: string },
  admission: HumanAuthorityAdmission | undefined,
): Promise<TicketWorkTrigger> => {
  const trigger = input.trigger
  const organization = await prisma.organization.findUnique({ where: { id: trigger.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw denied()
  if (!organization.externalOrgId) return trigger
  const work = input.workId ? await prisma.agentTicketWork.findFirst({ where: { id: input.workId,
    organizationId: trigger.organizationId, agentId: trigger.agentId, triggerId: trigger.id },
  select: { ownerOrigin: true } }) : null
  const origin = ScheduledTriggerLaunchOriginSchema.safeParse(input.workId
    ? work?.ownerOrigin : isJsonRecord(trigger.config) ? trigger.config['authorizerOrigin'] : undefined)
  if (!origin.success || origin.data.organizationId !== trigger.organizationId) throw denied()
  const agent = await prisma.agent.findFirst({ where: { id: trigger.agentId, organizationId: trigger.organizationId,
    deletedAt: null }, select: { visibility: true, ownerUserId: true } })
  if (!agent || agent.visibility === 'private' && agent.ownerUserId !== origin.data.userId) throw denied()
  if (!admission) throw new HumanAuthorityDeferredError('unavailable')
  const prepared = await preparePrivateTicketOwnerGrant(admission, { origin: origin.data,
    ownerUserId: origin.data.userId, triggerId: trigger.id })
  if (prepared.decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
  if (prepared.decision.status !== 'allowed' || !prepared.grant) throw denied()
  return { ...trigger, ownerOrigin: origin.data, ownerGrant: prepared.grant }
}

/** Only immutable work provenance is consumed under the effect transaction. */
export const consumeTicketWorkOwner = async (
  tx: Prisma.TransactionClient, trigger: TicketWorkTrigger, projectId: string, workId?: string,
): Promise<void> => {
  if (trigger.ownerPreparationError) throw trigger.ownerPreparationError
  const organization = await tx.organization.findUnique({ where: { id: trigger.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw denied()
  if (!organization.externalOrgId) return
  const work = workId ? await tx.agentTicketWork.findFirst({ where: { id: workId,
    organizationId: trigger.organizationId, agentId: trigger.agentId, triggerId: trigger.id },
  select: { ownerOrigin: true } }) : null
  const current = workId ? null : await tx.agentTrigger.findUnique({
    where: { id: trigger.id }, select: { config: true } })
  const raw = workId ? work?.ownerOrigin
    : isJsonRecord(current?.config) ? current.config['authorizerOrigin'] : undefined
  const origin = ScheduledTriggerLaunchOriginSchema.safeParse(raw)
  if (!origin.success || !trigger.ownerOrigin || JSON.stringify(origin.data) !== JSON.stringify(trigger.ownerOrigin)
    || await projectOwningTeamId(tx, projectId) !== origin.data.teamId) throw denied()
  const decision = await consumePrivateTicketOwnerGrant(tx, trigger.ownerGrant, { origin: origin.data,
    ownerUserId: origin.data.userId, organizationId: trigger.organizationId, teamId: origin.data.teamId,
    triggerId: trigger.id })
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa') throw denied()
  if (!await canMemberEditProjectBoards(tx, { organizationId: trigger.organizationId, projectId,
    userId: origin.data.userId, teamId: origin.data.teamId, liveEntitlements: decision.entitlements,
    isOrganizationAdmin: isAdminRole(decision.entitlements.organizationRole) })) throw denied()
}
