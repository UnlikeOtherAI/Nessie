import type { Prisma, PrismaClient } from '@prisma/client'
import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision, type UoaAssuranceResolver } from '@nessie/runtime'
import { isAdminRole, type AccountKind, type AuthorizedActionContext } from '@nessie/schemas'

/**
 * A team's mailbox as one of its members may see its settings. An address a
 * member connected for Clients only is invisible to everybody but that member
 * and its channel's managers, an owner or admin included, so its settings,
 * folder names and incoming actions are theirs alone too.
 */
export const teamMailboxVisibleTo = (teamId: string, userId: string): Prisma.MailboxConnectionWhereInput => ({
  ownerUserId: null, teamId,
  OR: [
    { clientsOnly: false },
    { commsEndpoint: null, createdByUserId: userId },
    { commsEndpoint: { grants: { some: { role: 'manager', userId } } } },
  ],
})

export type MailConnectionSettingsViewer = {
  organizationId: string; teamId: string; userId: string; isManager: boolean
  /** Signs the live UOA read for a session that carries an assurance credential. */
  assuranceResolver?: UoaAssuranceResolver
}

export type MailConnectionSettingsAccess = {
  kind: 'mailbox' | 'comms'
  id: string
  ownerUserId: string | null
  address: string
  /** The private owner, or a selected-team manager for a team mailbox. */
  canManage: boolean
  pollIntervalMinutes: number | null
  commsWhere: Prisma.CommsConnectionWhereInput
  mailboxWhere: Prisma.MailboxConnectionWhereInput
}

/**
 * One reading of who may see and change a connected mailbox's or Gmail
 * account's settings, shared by every per-account settings writer (mail sync,
 * signature): live selected-team authority, read under the connection's row
 * lock so a write cannot race an ownership transfer. Null is "not found".
 */
export const withMailConnectionSettingsAccess = async <T>(
  prisma: PrismaClient, viewer: MailConnectionSettingsViewer, target: { id: string; kind: AccountKind },
  actor: AuthorizedActionContext | undefined,
  run: (tx: Prisma.TransactionClient, access: MailConnectionSettingsAccess) => Promise<T>,
): Promise<T | null> => {
  if (target.kind !== 'mailbox' && target.kind !== 'comms') return null
  const kind = target.kind
  if (actor && (actor.actor.actorType !== 'user' || actor.actor.actorId !== viewer.userId
    || actor.tenant.organizationId !== viewer.organizationId || actor.tenant.teamId !== viewer.teamId)) return null
  const principal = { organizationId: viewer.organizationId, userId: viewer.userId,
    uoaIdentity: actor?.actionContext.uoaIdentity }
  // Fetch UOA outside connection locks; consumption revalidates subject/epoch/team bindings.
  // An assured session's read cannot be signed without the resolver, and both calls must use the same one.
  const entitlementDeps = { assuranceResolver: viewer.assuranceResolver }
  const preparedUoaRead = await prepareUoaEntitlementRead(prisma, principal, entitlementDeps)
  return prisma.$transaction(async (tx) => {
    if (kind === 'comms') {
      await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${target.id}::uuid FOR UPDATE`
    } else await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${target.id}::uuid FOR UPDATE`
    const decision = await resolveLiveEntitlementDecision(tx, principal, { ...entitlementDeps, preparedUoaRead })
    if (decision.status === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
    if (decision.status !== 'allowed') return null
    const live = decision.entitlements
    const member = live.kind === 'local' ? await tx.organizationMember.findUnique({ where: {
      organizationId_userId: { organizationId: viewer.organizationId, userId: viewer.userId },
    }, select: { role: true, deactivatedAt: true } }) : null
    if (live.kind === 'local' && (!member || member.deactivatedAt)) return null
    const manager = viewer.isManager && isAdminRole(live.kind === 'uoa' ? live.organizationRole : member!.role)
    const canReadTeam = live.kind === 'uoa' ? live.teamIds.includes(viewer.teamId)
      : manager || Boolean(await tx.teamMember.findFirst({ where: { userId: viewer.userId, teamId: viewer.teamId,
        team: { project: { organizationId: viewer.organizationId } } }, select: { teamId: true } }))
    if (live.kind === 'uoa' && !canReadTeam) return null
    const commsWhere: Prisma.CommsConnectionWhereInput = { id: target.id, organizationId: viewer.organizationId,
      ownerUserId: viewer.userId, teamId: viewer.teamId, provider: { in: ['google', 'microsoft'] } }
    const mailboxWhere: Prisma.MailboxConnectionWhereInput = {
      id: target.id, organizationId: viewer.organizationId, OR: [
      { ownerUserId: viewer.userId, teamId: null },
      ...(canReadTeam ? [teamMailboxVisibleTo(viewer.teamId, viewer.userId)] : []),
    ] }
    const select = { pollIntervalMinutes: true, ownerUserId: true }
    const row = kind === 'comms'
      ? await tx.commsConnection.findFirst({ where: commsWhere, select: { ...select, externalUserId: true } })
      : await tx.mailboxConnection.findFirst({ where: mailboxWhere, select: { ...select, address: true } })
    if (!row) return null
    const canManage = row.ownerUserId === viewer.userId || row.ownerUserId === null && manager
    return run(tx, { kind, id: target.id, ownerUserId: row.ownerUserId, canManage,
      address: 'address' in row ? row.address : row.externalUserId, pollIntervalMinutes: row.pollIntervalMinutes, commsWhere, mailboxWhere })
  })
}
