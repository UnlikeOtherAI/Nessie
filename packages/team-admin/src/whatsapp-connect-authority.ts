import type { Prisma, PrismaClient } from '@prisma/client'
import { captureSavedActorAuthority, prepareSavedActorAuthority, type HumanAuthorityAdmission,
  type LiveEntitlementDecision } from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'

export class WhatsAppConnectError extends Error {
  constructor(readonly code: string, readonly status = 409) {
    super('WhatsApp connection could not be completed')
    this.name = 'WhatsAppConnectError'
  }
}
export type WhatsAppConnectScope = { organizationId: string; teamId: string; userId: string }
type Db = PrismaClient | Prisma.TransactionClient

const requireManager = async (db: Db, scope: WhatsAppConnectScope, decision: LiveEntitlementDecision) => {
  if (decision.status !== 'allowed') throw new WhatsAppConnectError('AUTHORITY_REQUIRED',
    decision.status === 'unavailable' ? 503 : 403)
  if (decision.entitlements.kind === 'uoa') {
    const team = await db.team.findUnique({ where: { id: scope.teamId }, select: { externalTeamId: true } })
    if (!team?.externalTeamId || !decision.entitlements.teamIds.includes(scope.teamId)
      || !isAdminRole(decision.entitlements.organizationRole)
        && !isAdminRole(decision.entitlements.teamRoles[team.externalTeamId])) {
      throw new WhatsAppConnectError('AUTHORITY_REQUIRED', 403)
    }
    return
  }
  const [org, team] = await Promise.all([
    db.organizationMember.findFirst({ where: { organizationId: scope.organizationId, userId: scope.userId,
      deactivatedAt: null }, select: { role: true } }),
    db.teamMember.findUnique({ where: { teamId_userId: { teamId: scope.teamId, userId: scope.userId } },
      select: { role: true } }),
  ])
  if (!isAdminRole(org?.role) && !isAdminRole(team?.role)) throw new WhatsAppConnectError('AUTHORITY_REQUIRED', 403)
}

export const captureWhatsAppManager = async (tx: Prisma.TransactionClient, scope: WhatsAppConnectScope,
  actor: AuthorizedActionContext) => {
  const saved = await captureSavedActorAuthority(tx, scope, actor)
  await requireManager(tx, scope, saved.decision.status === 'expired' ? { status: 'unavailable' } : saved.decision)
  if (!saved.origin) throw new WhatsAppConnectError('AUTHORITY_REQUIRED', 403)
  return saved.origin
}

/** Reuse the original assurance receipt; another login cannot revive an abandoned signup. */
export const prepareWhatsAppManager = async (prisma: PrismaClient, scope: WhatsAppConnectScope, origin: unknown,
  humanAuthority?: HumanAuthorityAdmission) => {
  const prepared = await prepareSavedActorAuthority(prisma, { ...scope, origin }, humanAuthority)
  await requireManager(prisma, scope, prepared.decision.status === 'expired' ? { status: 'unavailable' } : prepared.decision)
  return async (tx: Prisma.TransactionClient, currentOrigin: unknown) => {
    const decision = await prepared.consume(tx, currentOrigin)
    await requireManager(tx, scope, decision.status === 'expired' ? { status: 'unavailable' } : decision)
  }
}
