import type { UoaAssuranceResolver } from '@nessie/runtime'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { stableStringify } from '@nessie/db'
import { lockSmsNumber, SmsDomainError, createUoaSmsRuntime, resolveSelectedTeamManagement,
  retireSmsPrepaidAuthority } from '@nessie/team-admin'
import { createUoaBillingClient } from '../uoa-billing-client.js'
import { createUoaSmsBilling } from '../uoa-sms-billing.js'

export const SmsPrepaidConsentSchema = z.object({ revision: z.number().int().nonnegative(),
  idempotencyKey: z.string().uuid(), reserveCredits: z.string().regex(/^\d+(?:\.\d+)?$/).max(80).nullable(),
  authorizeAgent: z.boolean() }).strict()

/** Selected-team consent uses its signed member subject and the existing UOA prepaid account. */
export const setSmsPrepaidConsent = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  numberId: string, teamId: string, raw: z.infer<typeof SmsPrepaidConsentSchema>, ports: {
    assuranceResolver: UoaAssuranceResolver
    billing?: Pick<ReturnType<typeof createUoaSmsBilling>, 'subject' | 'standingHold' | 'grant'>
    machine?: Pick<NonNullable<ReturnType<typeof createUoaSmsRuntime>>, 'revokeGrant' | 'retireStanding'>
  }) => {
  const input = SmsPrepaidConsentSchema.parse(raw)
  if (actor.tenant.teamId !== teamId) throw new SmsDomainError('PREPAID_SCOPE_CHANGED')
  const revoke = !input.authorizeAgent && input.reserveCredits === null
  const machine = revoke ? null : ports.machine ?? createUoaSmsRuntime()
  if (!revoke && !machine) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
  const billing = revoke ? null : ports.billing ?? createUoaSmsBilling(await createUoaBillingClient(prisma, actor,
    { assuranceResolver: ports.assuranceResolver }),
    actor.tenant.organizationId)
  const fingerprint = createHash('sha256').update(stableStringify({ ...input, numberId, teamId })).digest('hex')
  const operation = await prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, numberId)
    const permission = await resolveSelectedTeamManagement(prisma, actor,
      { assuranceResolver: ports.assuranceResolver })
    if (!permission.isTeamMember || !permission.canManageTeam || permission.teamId !== teamId) {
      throw new SmsDomainError('FORBIDDEN', 403)
    }
    const previous = await tx.smsOperation.findUnique({ where: { organizationId_key: {
      organizationId: actor.tenant.organizationId, key: input.idempotencyKey,
    } } })
    if (previous) {
      const frozen = z.object({ fingerprint: z.string() }).safeParse(previous.input)
      if (previous.kind !== (revoke ? 'prepaid_revoke' : 'prepaid') || previous.actorUserId !== actor.actor.actorId
        || !frozen.success || frozen.data.fingerprint !== fingerprint) throw new SmsDomainError('OPERATION_KEY_REUSED')
      return previous
    }
    const allocation = await tx.smsAllocation.findFirst({ where: { numberId, endedAt: null,
      endpoint: { teamId, organizationId: actor.tenant.organizationId },
      number: { smsCapable: true, revision: input.revision,
        status: { notIn: ['released', 'suspended', 'unacquired'] } } },
          include: { endpoint: { include: { agentAccess: true } } } })
    const acquisition = await tx.smsOperation.findFirst({ where: { numberId, kind: 'acquire', state: 'succeeded' } })
    if (!allocation || !acquisition) throw new SmsDomainError('REVISION_CHANGED')
    if (revoke) {
      await retireSmsPrepaidAuthority(tx, numberId, allocation.id, false, { grantsOnly: true })
      await tx.smsNumber.update({ where: { id: numberId }, data: { revision: { increment: 1 } } })
      return tx.smsOperation.create({ data: { organizationId: actor.tenant.organizationId,
        actorUserId: actor.actor.actorId, numberId, key: input.idempotencyKey, kind: 'prepaid_revoke',
        state: 'active', input: { fingerprint } } })
    }
    if (!billing) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
    const { subject } = billing
    const delegate = allocation.endpoint.agentAccess[0]
    if (input.authorizeAgent && !delegate) throw new SmsDomainError('AGENT_REQUIRED')
    return tx.smsOperation.create({ data: { organizationId: actor.tenant.organizationId,
      actorUserId: actor.actor.actorId, numberId, key: input.idempotencyKey, kind: 'prepaid', state: 'pending',
      input: { fingerprint, resourceId: acquisition.id, allocationId: allocation.id,
        delegateId: input.authorizeAgent ? delegate!.id : null,
        delegateRevision: input.authorizeAgent ? delegate!.updatedAt.toISOString() : null,
        externalOrganizationId: subject.organizationId, externalTeamId: subject.teamId,
        externalUserId: subject.userId, grantId: null } } })
  })
  if (operation.state === 'active') return { id: numberId, operationId: operation.id, state: 'active' }
  if (!machine || !billing) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
  const frozen = z.object({ resourceId: z.string(), allocationId: z.string(), delegateId: z.string().nullable(),
    delegateRevision: z.string().nullable(), grantId: z.string().nullable() }).parse(operation.input)
  if (operation.state !== 'pending') throw new SmsDomainError('PREPAID_SCOPE_CHANGED')
  if (input.reserveCredits !== null) {
    await billing.standingHold(frozen.resourceId, frozen.allocationId, input.reserveCredits, operation.id)
  }
  const grant = frozen.delegateId ? await billing.grant(frozen.resourceId, frozen.allocationId,
    frozen.delegateId, operation.id) : null
  const changed = await prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, numberId)
    const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: operation.id } })
    if (current.state === 'active') return null
    const permission = await resolveSelectedTeamManagement(prisma, actor,
      { assuranceResolver: ports.assuranceResolver })
    const allocation = await tx.smsAllocation.findFirst({ where: { id: frozen.allocationId, endedAt: null } })
    const delegate = frozen.delegateId ? await tx.commsEndpointAgentAccess.findUnique({
      where: { id: frozen.delegateId } }) : null
    if (current.state !== 'pending' || !permission.isTeamMember || !permission.canManageTeam
      || permission.teamId !== teamId || !allocation
      || (frozen.delegateId && delegate?.updatedAt.toISOString() !== frozen.delegateRevision)) {
      // Record a returned grant even after retirement won, so durable recovery can revoke it.
      if (grant) await tx.smsOperation.update({ where: { id: operation.id }, data: {
        input: { ...(current.input as Prisma.JsonObject), grantId: grant.id } } })
      return { retireHold: !allocation }
    }
    await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'active',
      input: { ...(operation.input as Prisma.JsonObject), grantId: grant?.id ?? null } } })
    return null
  })
  if (changed) {
    if (grant) await machine.revokeGrant(grant.id)
    if (changed.retireHold) await machine.retireStanding(frozen.resourceId, frozen.allocationId)
    throw new SmsDomainError('PREPAID_SCOPE_CHANGED')
  }
  return { id: numberId, operationId: operation.id, state: 'active' }
}
