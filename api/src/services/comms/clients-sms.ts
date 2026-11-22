import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { lockSmsNumber, personalSmsOwnerHome, resolveSelectedTeamManagement, SmsDomainError } from '@nessie/team-admin'
import { canShareMailboxInTeam } from './mailbox-sharing.js'
import type { RouteDeps } from '../../routes/types.js'

type Db = Prisma.TransactionClient | PrismaClient
type Audience = 'personal' | 'team'

const unavailable = () => new SmsDomainError('NUMBER_UNAVAILABLE', 404)

export const eligibleClientsSmsNumber = async (
  db: Db, actor: AuthorizedActionContext, audience: Audience, canManageTeam: boolean,
) => {
  const { organizationId, teamId } = actor.tenant
  if (!teamId || !await canShareMailboxInTeam(db, actor)) throw unavailable()
  const endpoint = { organizationId, teamId, provider: 'sms' as const, status: { in: ['active' as const, 'read_only' as const] } }
  if (audience === 'personal') {
    const owner = await db.user.findUnique({ where: { id: actor.actor.actorId }, select: { uoaSub: true } })
    if (!owner?.uoaSub) return null
    return {
      endedAt: null, messagingSharedAt: null, personalOwnerSub: owner.uoaSub, endpoint,
    } satisfies Prisma.SmsAllocationWhereInput
  }
  const managers = canManageTeam ? {} : { grants: { some: { userId: actor.actor.actorId, role: 'manager' as const } } }
  return {
    endedAt: null,
    OR: [{ personalOwnerSub: null }, { messagingSharedAt: { not: null } }],
    endpoint: { ...endpoint, grantRequired: false, ...managers },
  } satisfies Prisma.SmsAllocationWhereInput
}

const teamManagement = async (deps: RouteDeps, actor: AuthorizedActionContext) => {
  const result = await resolveSelectedTeamManagement(deps.prisma, actor,
    { assuranceResolver: deps.uoaAssuranceResolver })
  return result.canManageTeam && result.isTeamMember && result.teamId === actor.tenant.teamId
}

export const listClientsSmsNumbers = async (deps: RouteDeps, actor: AuthorizedActionContext, audience: Audience) => {
  const managed = audience === 'team' && await teamManagement(deps, actor)
  const where = await eligibleClientsSmsNumber(deps.prisma, actor, audience, managed)
  if (!where) return []
  const allocations = await deps.prisma.smsAllocation.findMany({ where, orderBy: { id: 'asc' }, select: {
    id: true,
    endpoint: { select: { id: true, label: true, address: true } },
    number: { select: { revision: true } },
  } })
  return allocations.map(({ id, endpoint, number }) => ({ id, endpointId: endpoint.id, label: endpoint.label,
    address: endpoint.address, revision: number.revision }))
}

export const connectClientsSmsNumber = async (deps: RouteDeps, actor: AuthorizedActionContext,
  input: { id: string; revision: number; audience: Audience }) => {
  const managed = input.audience === 'team' && await teamManagement(deps, actor)
  const where = await eligibleClientsSmsNumber(deps.prisma, actor, input.audience, managed)
  if (!where) throw unavailable()
  const selected = await deps.prisma.smsAllocation.findFirst({
    where: { ...where, id: input.id }, select: { numberId: true },
  })
  if (!selected) throw unavailable()
  return deps.prisma.$transaction(async tx => {
    await lockSmsNumber(tx, selected.numberId)
    const stillManaged = managed && await teamManagement(deps, actor)
    const current = await eligibleClientsSmsNumber(tx, actor, input.audience, stillManaged)
    if (!current) throw unavailable()
    const allocation = await tx.smsAllocation.findFirst({
      where: { ...current, id: input.id, numberId: selected.numberId, number: { revision: input.revision } },
      select: { endpointId: true, endpoint: { select: { audience: true } } },
    })
    if (!allocation) throw unavailable()
    if (input.audience === 'team' && allocation.endpoint.audience !== 'team') {
      await tx.commsEndpoint.update({ where: { id: allocation.endpointId },
        data: { audience: 'team', sharedAt: new Date() } })
      const userId = actor.actor.actorId
      await tx.commsEndpointGrant.upsert({
        where: { endpointId_userId: { endpointId: allocation.endpointId, userId } },
        create: { endpointId: allocation.endpointId, userId, role: 'manager', grantedByUserId: userId },
        update: { role: 'manager' },
      })
    }
    return { endpointId: allocation.endpointId }
  })
}

const PAGE = 50

export const readClientsPersonalSms = async (deps: RouteDeps, actor: AuthorizedActionContext, endpointId: string,
  cursor?: { at: string; id: string }) => {
  const where = await eligibleClientsSmsNumber(deps.prisma, actor, 'personal', false)
  if (!where) throw unavailable()
  const allocation = await deps.prisma.smsAllocation.findFirst({ where: { ...where, endpointId }, select: {
    id: true, personalOwnerSub: true,
    endpoint: { select: { organizationId: true, teamId: true, label: true, address: true } },
  } })
  if (!allocation?.personalOwnerSub) throw unavailable()
  const home = await personalSmsOwnerHome(deps.prisma,
    { ...allocation.endpoint, ownerSubject: allocation.personalOwnerSub })
  const after = cursor ? { OR: [
    { updatedAt: { lt: new Date(cursor.at) } },
    { updatedAt: new Date(cursor.at), id: { lt: cursor.id } },
  ] } : {}
  const rows = home?.ownerUserId === actor.actor.actorId ? await deps.prisma.thread.findMany({
    where: { channelId: home.id, metadata: { path: ['personalSmsAllocationId'], equals: allocation.id }, ...after },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: PAGE + 1,
    select: { id: true, title: true, channelId: true, updatedAt: true },
  }) : []
  const last = rows[PAGE - 1]
  // Ownership is read again after the threads, so a number handed over meanwhile shows nothing.
  const stillOwned = await eligibleClientsSmsNumber(deps.prisma, actor, 'personal', false)
  if (!stillOwned || !await deps.prisma.smsAllocation.count({ where: { ...where, id: allocation.id } })) {
    throw unavailable()
  }
  return {
    address: allocation.endpoint.address,
    items: rows.slice(0, PAGE).map(row => ({ ...row, updatedAt: row.updatedAt.toISOString() })),
    next: last && rows.length > PAGE ? { id: last.id, at: last.updatedAt.toISOString() } : null,
  }
}
