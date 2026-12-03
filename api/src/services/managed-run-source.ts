import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canReadAgentMailbox } from '@nessie/runtime'
import type { RouteDeps } from '../routes/types.js'
import { visibleCommsTeamIds } from './comms/access.js'
import { canShareMailboxInTeam } from './comms/mailbox-sharing.js'

export type ManagedRunSource = {
  kind: 'crmWatch' | 'ownerSms' | 'guestBooking' | 'agentEmail'
  href: string
}

const allocationSelect = {
  endedAt: true, messagingSharedAt: true, personalOwnerSub: true, numberId: true,
  endpoint: { select: { organizationId: true, teamId: true, status: true } },
} satisfies Prisma.SmsAllocationSelect

const sourceSelect = {
  id: true, agentId: true, guestBookingKind: true,
  crmWatch: { select: {
    organizationId: true, teamId: true, userId: true, authorityId: true, objectId: true, recordId: true,
  } },
  personalSmsAccess: { select: { endpoint: { select: {
    smsAllocations: { where: { endedAt: null }, select: allocationSelect, take: 1 },
  } } } },
  guestBookingAllocation: { select: allocationSelect },
  admittedMailbox: { select: { id: true, agentId: true, principalUserId: true } },
} satisfies Prisma.AgentTriggerSelect

type SourceRow = Prisma.AgentTriggerGetPayload<{ select: typeof sourceSelect }>
type SourceDeps = Pick<RouteDeps, 'prisma'> & Partial<Pick<RouteDeps, 'uoaAssuranceResolver'>>
type Allocation = Prisma.SmsAllocationGetPayload<{ select: typeof allocationSelect }>

const managedWhere = (actor: AuthorizedActionContext, teamId: string): Prisma.AgentTriggerWhereInput => {
  const organizationId = actor.tenant.organizationId
  const allocation = { endedAt: null, endpoint: { organizationId, teamId } }
  return { retiredAt: null, OR: [
    { crmWatch: { organizationId, teamId, userId: actor.actor.actorId } },
    { personalSmsAccess: { endpoint: { smsAllocations: { some: allocation } } } },
    { guestBookingAllocation: allocation },
    { admittedMailbox: { organizationId, teamId, retiredAt: null, deletedAt: null } },
  ] }
}

export const createManagedRunSourceReader = (deps: SourceDeps, actor: AuthorizedActionContext) => {
  const { prisma } = deps
  const { organizationId, teamId } = actor.tenant
  const userId = actor.actor.actorId
  const readScope = actor.actor.actorType === 'user' && teamId && !actor.actionContext.agentCredentialId ? teamId : null
  let smsOwner: Promise<string | null> | undefined
  const readCrmAuthority = async (teamId: string) => {
    if (!(await visibleCommsTeamIds(prisma, actor)).includes(teamId)) return null
    return prisma.commsCrmAuthority.findUnique({
      where: { organizationId_teamId: { organizationId, teamId } },
      select: { id: true, provider: true },
    })
  }
  let crmAuthority: ReturnType<typeof readCrmAuthority> | undefined

  const readPhone = async (allocation: Allocation | null | undefined, kind: 'ownerSms' | 'guestBooking',
    requiresPrivateTexts: boolean): Promise<ManagedRunSource | null> => {
    if (!allocation || !readScope || allocation.endedAt || !allocation.personalOwnerSub
      || allocation.endpoint.teamId !== readScope || allocation.endpoint.organizationId !== organizationId
      || allocation.endpoint.status === 'disconnected' || (requiresPrivateTexts && allocation.messagingSharedAt)) return null
    smsOwner ??= canShareMailboxInTeam(prisma, actor).then(async allowed => {
      if (!allowed) return null
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { uoaSub: true } })
      return user?.uoaSub ?? null
    })
    if (await smsOwner !== allocation.personalOwnerSub) return null
    return { kind, href: `/admin/teams/${readScope}/phone-numbers/${allocation.numberId}` }
  }

  const sourceOf = async (row: SourceRow): Promise<ManagedRunSource | null> => {
    if (!readScope || !row.agentId) return null
    if (row.crmWatch) {
      const watch = row.crmWatch
      if (watch.organizationId !== organizationId || watch.teamId !== readScope || watch.userId !== userId) return null
      crmAuthority ??= readCrmAuthority(readScope)
      const authority = await crmAuthority
      if (!authority || authority.id !== watch.authorityId || authority.provider !== 'deepcrm') return null
      return { kind: 'crmWatch', href: `/comms/records/deepcrm/${readScope}/${watch.objectId}/${watch.recordId}` }
    }
    if (row.personalSmsAccess) return readPhone(row.personalSmsAccess.endpoint.smsAllocations[0], 'ownerSms', true)
    if (row.guestBookingAllocation) {
      if (row.guestBookingKind !== 'sms' && row.guestBookingKind !== 'voice') return null
      return readPhone(row.guestBookingAllocation, 'guestBooking', row.guestBookingKind === 'sms')
    }
    const mailbox = row.admittedMailbox
    if (!mailbox || mailbox.agentId !== row.agentId
      || (mailbox.principalUserId && mailbox.principalUserId !== userId)
      || !await canReadAgentMailbox(prisma, { mailboxId: mailbox.id, organizationId, teamId: readScope, userId,
        uoaIdentity: actor.actionContext.uoaIdentity },
      { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver })) {
      return null
    }
    return { kind: 'agentEmail', href: `/admin/agents/${row.agentId}/mailbox` }
  }

  const read = async (where: Prisma.AgentTriggerWhereInput) => !readScope ? [] : prisma.agentTrigger.findMany({
    where: { AND: [where, managedWhere(actor, readScope)] }, select: sourceSelect, orderBy: { createdAt: 'asc' },
  })

  return {
    async forTrigger(triggerId: string) {
      const [row] = await read({ id: triggerId })
      return row ? sourceOf(row) : null
    },
    async forAgent(agentId: string) {
      const sources = await Promise.all((await read({ agentId })).map(sourceOf))
      const distinct = new Map<string, ManagedRunSource>()
      for (const source of sources) if (source) distinct.set(`${source.kind}:${source.href}`, source)
      return [...distinct.values()]
    },
  }
}
