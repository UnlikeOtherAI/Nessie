import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { advanceCommsEndpointFences, createUoaSmsRuntime, lockSmsNumber, SmsDomainError } from '@nessie/team-admin'
import { z } from 'zod'
import type { RouteDeps } from '../../routes/types.js'
import { eligibleClientsSmsNumber } from './clients-sms.js'
import { publishSmsHistory } from './share-sms-history.js'
import { canShareMailboxInTeam } from './mailbox-sharing.js'

const fundingRequired = () => new SmsDomainError('TEAM_SMS_FUNDING_REQUIRED')
const missing = () => new SmsDomainError('NUMBER_UNAVAILABLE', 404)
const funding = z.object({ allocationId: z.string(), grantId: z.string(), resourceId: z.string(),
  delegateId: z.string(), delegateRevision: z.string() })

type FundingInput = { id: string; endpointId: string; numberId: string; teamId: string }

const responderFunding = async (db: Prisma.TransactionClient, input: FundingInput) => {
  const delegate = await db.commsEndpointAgentAccess.findFirst({ where: { endpointId: input.endpointId,
    mode: { in: ['auto', 'draft'] },
    agent: { teamId: input.teamId, visibility: 'team', agentKind: 'shared', systemManaged: false, deletedAt: null } },
    select: { id: true, updatedAt: true } })
  if (!delegate) throw fundingRequired()
  const operations = await db.smsOperation.findMany({ where: { numberId: input.numberId, kind: 'prepaid', state: 'active',
    input: { path: ['allocationId'], equals: input.id } }, orderBy: { createdAt: 'desc' }, select: { input: true } })
  for (const operation of operations) {
    const parsed = funding.safeParse(operation.input)
    if (parsed.success && parsed.data.delegateId === delegate.id
      && parsed.data.delegateRevision === delegate.updatedAt.toISOString()) return parsed.data
  }
  throw fundingRequired()
}

type SmsShareBilling = Pick<NonNullable<ReturnType<typeof createUoaSmsRuntime>>, 'standingStatus' | 'readGrant'>

export const shareSmsNumber = async (deps: RouteDeps, actor: AuthorizedActionContext,
  input: { id: string; teamId: string; address: string; revision: number },
  billing: SmsShareBilling | null = createUoaSmsRuntime()) => {
  const userId = actor.actor.actorId
  if (actor.tenant.teamId !== input.teamId || !await canShareMailboxInTeam(deps.prisma, actor)) throw missing()
  const read = async (db: Prisma.TransactionClient) => {
    const scope = await eligibleClientsSmsNumber(db, actor, 'personal', false)
    if (!scope) throw missing()
    const current = await db.smsAllocation.findFirst({ where: { ...scope, id: input.id,
      number: { revision: input.revision, status: 'active', routingReady: true, registrationReady: true },
      endpoint: { ...scope.endpoint, address: input.address, status: 'active' } },
      include: { endpoint: true, number: { select: { accountSid: true } } } })
    if (!current?.personalOwnerSub) throw missing()
    return { current, owner: current.personalOwnerSub, grant: await responderFunding(db, { ...current,
      teamId: input.teamId }) }
  }
  const { current, grant } = await read(deps.prisma)
  if (!billing) throw fundingRequired()
  const [hold, remote] = await Promise.all([
    billing.standingStatus(grant.resourceId, current.id), billing.readGrant(grant.grantId)])
  if (hold.state !== 'active' || !(Number(hold.reserved_credits) > 0) || remote.state !== 'active'
    || remote.delegate_id !== grant.delegateId || remote.number_id !== grant.resourceId
    || remote.allocation_id !== current.id) throw fundingRequired()
  return deps.prisma.$transaction(async tx => {
    await lockSmsNumber(tx, current.numberId)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${current.endpointId}))`
    const checked = await read(tx)
    if (checked.grant.grantId !== grant.grantId
      || checked.grant.delegateRevision !== grant.delegateRevision) throw fundingRequired()
    const sharedAt = new Date()
    await advanceCommsEndpointFences(tx, current.endpointId)
    await publishSmsHistory(tx, { allocationId: current.id, numberId: current.numberId, endpoint: current.endpoint,
      ownerId: userId, ownerSubject: checked.owner, accountSid: current.number.accountSid }, sharedAt)
    await tx.smsAllocation.update({ where: { id: current.id }, data: { messagingSharedAt: sharedAt } })
    await tx.smsNumber.update({ where: { id: current.numberId }, data: { revision: { increment: 1 } } })
    await tx.commsEndpoint.update({ where: { id: current.endpointId }, data: { audience: 'team', grantRequired: false, sharedAt } })
    await tx.commsEndpointGrant.upsert({ where: { endpointId_userId: { endpointId: current.endpointId, userId } },
      create: { endpointId: current.endpointId, userId, role: 'manager', grantedByUserId: userId }, update: { role: 'manager' } })
    return { endpointId: current.endpointId }
  }, { timeout: 60_000 })
}
