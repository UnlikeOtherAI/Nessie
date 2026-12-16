import { readTicketAuthorizerPeople } from './ticket-authorizer-people.js'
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
export const prepareTicketWorkOwner = async <T extends {
  id: string; agentId: string; organizationId: string; config: unknown
}>(
  prisma: PrismaClient, input: { trigger: T; workId?: string },
  admission: HumanAuthorityAdmission | undefined,
): Promise<T & Pick<TicketWorkTrigger, 'ownerOrigin' | 'ownerGrant' | 'ownerPeople'>> => {
  const trigger = input.trigger
  const organization = await prisma.organization.findUnique({ where: { id: trigger.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw denied()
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
  const admitted = { ...trigger, ownerOrigin: origin.data, ownerGrant: prepared.grant }
  if (!organization.externalOrgId && prepared.decision.entitlements.kind === 'local') return admitted
  if (prepared.decision.entitlements.kind !== 'uoa') throw denied()
  try {
    return { ...admitted, ownerPeople: await readTicketAuthorizerPeople(prisma, admitted, admission) }
  } catch (error) {
    if (error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied') throw denied()
    throw error
  }
}

/** Only immutable work provenance is consumed under the effect transaction. */
export const consumeTicketWorkOwner = async (
  tx: Prisma.TransactionClient, trigger: Pick<TicketWorkTrigger,
    'id' | 'agentId' | 'organizationId' | 'ownerPreparationError' | 'ownerGrant' | 'ownerOrigin'>,
  projectId: string, workId?: string,
): Promise<void> => {
  if (trigger.ownerPreparationError) throw trigger.ownerPreparationError
  const organization = await tx.organization.findUnique({ where: { id: trigger.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw denied()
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
  if (decision.status === 'expired' || decision.status === 'unavailable') {
    throw new HumanAuthorityDeferredError('unavailable')
  }
  if (decision.status !== 'allowed') throw denied()
  let organizationAdmin: boolean
  if (decision.entitlements.kind === 'uoa') organizationAdmin = isAdminRole(decision.entitlements.organizationRole)
  else {
    if (organization.externalOrgId) throw denied()
    const member = await tx.organizationMember.findUnique({ where: { organizationId_userId: {
      organizationId: trigger.organizationId, userId: origin.data.userId } },
    select: { role: true, deactivatedAt: true } })
    if (!member || !member.role || member.deactivatedAt || !await tx.teamMember.findUnique({
      where: { teamId_userId: { teamId: origin.data.teamId, userId: origin.data.userId } },
      select: { userId: true },
    })) throw denied()
    organizationAdmin = isAdminRole(member.role)
  }
  if (!await canMemberEditProjectBoards(tx, { organizationId: trigger.organizationId, projectId,
    userId: origin.data.userId, teamId: origin.data.teamId, liveEntitlements: decision.entitlements,
    isOrganizationAdmin: organizationAdmin })) throw denied()
}
