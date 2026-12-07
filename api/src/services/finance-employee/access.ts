import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyRequest } from 'fastify'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { prepareFinanceHumanAuthority } from '../finance-authority.js'
import { interactivePresence } from '../secret-reveal-verification.js'

export async function prepareEmployeeAccess(request: FastifyRequest, source: AuthorizedActionContext) {
  const denied = (): never => { throw new FinanceNativeAccessError('person_required') }
  try { interactivePresence(request, source) } catch { return denied() }
  const identity = source.actionContext.uoaIdentity
  const { organizationId, teamId } = source.tenant
  if (!teamId || !identity?.subject || source.actionContext.toolId ||
    (source.actionContext.teamId && source.actionContext.teamId !== teamId)) return denied()
  const actor = await prepareFinanceHumanAuthority(source, true, failure => {
    throw new FinanceNativeAccessError(failure === 'unavailable' ? 'authority_unavailable' : 'authority_denied')
  })
  const scope = { organizationId, teamId }
  const check = async (db: PrismaClient | Prisma.TransactionClient) => {
    const decision = await consumeActorHumanAuthority(db, actor)
    if (decision.status === 'expired' || decision.status === 'unavailable') throw new FinanceNativeAccessError('authority_unavailable')
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || decision.entitlements.userId !== actor.actor.actorId || decision.entitlements.organizationId !== organizationId
      || !decision.entitlements.teamIds.includes(teamId)) return denied()
    const selected = await db.team.findFirst({ where: { id: teamId, externalTeamId: identity.teamId,
      externalOrgId: identity.organizationId }, select: { id: true } })
    if (!identity.teamId || !selected) return denied()
  }
  return { scope, uoaSubject: identity.subject, actor, check }
}
export type EmployeeAccess = Awaited<ReturnType<typeof prepareEmployeeAccess>>
