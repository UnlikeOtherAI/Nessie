import type { PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, type UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { readPublicationTeamAudience } from '../pa-tools/publication-audience.js'
import { HumanAuthorityDeferredError } from '../human-authority.js'
import { liveApproverOrNull } from './approver.js'

export type EmailApproverReader = { actorContext?: AuthorizedActionContext;
  uoaAssuranceResolver?: UoaAssuranceResolver }

/** Pin the existing mailbox steward using canonical facts read as this actual author. */
export const resolveEmailApprover = async (
  prisma: PrismaClient, input: { organizationId: string; userId: string | null | undefined },
  reader: EmailApproverReader = {},
): Promise<string | null> => {
  if (!input.userId) return null
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new HumanAuthorityDeferredError('denied')
  if (!organization.externalOrgId) return liveApproverOrNull(prisma, input)
  const actor = reader.actorContext
  const teamId = actor?.tenant.teamId ?? actor?.actionContext.teamId
  if (!actor || !teamId || actor.tenant.organizationId !== input.organizationId) {
    throw new HumanAuthorityDeferredError('denied')
  }
  const current = await consumeActorHumanAuthority(prisma, actor)
  if (current.status !== 'allowed') throw new HumanAuthorityDeferredError(
    current.status === 'denied' ? 'denied' : 'unavailable')
  const effectiveUserId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (effectiveUserId === input.userId) return input.userId
  const people = await readPublicationTeamAudience({ prisma, actorContext: actor,
    uoaAssuranceResolver: reader.uoaAssuranceResolver }, input.organizationId, teamId)
  return people.some(person => person.userId === input.userId) ? input.userId : null
}
