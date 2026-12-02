import type { AuthorizedActionContext } from '@nessie/schemas'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  resolveSelectedTeamManagement, setCommsEndpointAgentAccess, listCommsEndpointAgentCandidates,
  SmsDomainError, lockSmsNumber, personalSmsOwnerHome,
  retireSmsPrepaidAuthority, createUoaSmsRuntime,
  recoverSmsInboundFinancialReceipt,
  listPhoneVoiceAgentCandidates, setPhoneVoiceAgent,
  setPhoneNumberOwner, listTeamMembers, resolveUoaRosterTeam,
  withUoaRosterSubjectAssertion,
} from '@nessie/team-admin'
import type { RouteDeps } from '../../routes/types.js'
import type { CommsSmsRuntime } from '../../routes/comms/sms-runtime.js'
import { setSmsPrepaidConsent, SmsPrepaidConsentSchema } from './sms-prepaid-consent.js'
import { createUoaBillingClient } from '../uoa-billing-client.js'
import { createUoaSmsBilling } from '../uoa-sms-billing.js'
import { createSmsActor } from './sms-authority.js'

import { configurePhoneVoiceGrants } from '../voice/telephony/phone-voice-grants.js'

export const readManagedSmsNumber = async (deps: RouteDeps, actor: AuthorizedActionContext,
  params: { teamId: string; id: string }) => {
  if (actor.tenant.teamId !== params.teamId) return null
  const access = await resolveSelectedTeamManagement(deps.prisma, actor,
    { assuranceResolver: deps.uoaAssuranceResolver })
  if (!access.canManageTeam || !access.isTeamMember || access.teamId !== params.teamId) return null
  const allocation = await deps.prisma.smsAllocation.findFirst({ where: {
    numberId: params.id, endedAt: null, endpoint: { teamId: params.teamId,
      organizationId: actor.tenant.organizationId },
  }, include: { number: true } })
  return allocation ? { actor, params, allocation } : null
}
type ManagedSmsNumber = NonNullable<Awaited<ReturnType<typeof readManagedSmsNumber>>>

export const smsNumberGetAgentCandidates = async (deps: RouteDeps, selected: ManagedSmsNumber) => {
  if (!selected.allocation.number.smsCapable) return listPhoneVoiceAgentCandidates(deps.prisma, {
    organizationId: selected.actor.tenant.organizationId, teamId: selected.params.teamId,
    userId: selected.actor.actor.actorId,
  })
  // `readManagedSmsNumber` has just read this person's team membership from UOA in a bound organisation.
  const organization = await deps.prisma.organization.findUnique({
    where: { id: selected.actor.tenant.organizationId }, select: { externalOrgId: true } })
  return listCommsEndpointAgentCandidates(deps.prisma, {
    organizationId: selected.actor.tenant.organizationId, endpointId: selected.allocation.endpointId,
    teamId: selected.params.teamId, viewerUserId: selected.actor.actor.actorId,
    uoaMembershipVerified: Boolean(organization?.externalOrgId && selected.actor.actionContext.uoaIdentity),
  })
}

export const SmsNumberVoiceAgentFields = {
  revision: z.number().int().nonnegative(), agentId: z.string().uuid().nullable(), allowed: z.boolean(),
}
export const SmsNumberSetVoiceAgentInput = z.object(SmsNumberVoiceAgentFields).strict()
  .refine((value) => value.allowed || value.agentId === null)

export const smsNumberSetVoiceAgent = async (deps: RouteDeps, selected: ManagedSmsNumber,
  sms: CommsSmsRuntime, body: z.infer<typeof SmsNumberSetVoiceAgentInput>) => {
  await setPhoneVoiceAgent(sms, await createSmsActor(deps, selected.actor), {
    numberId: selected.params.id, teamId: selected.params.teamId,
    revision: body.revision, agentId: body.agentId, allowed: body.allowed,
    authorizeTeamManagement: async () => {
      const access = await resolveSelectedTeamManagement(deps.prisma, selected.actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      return access.isTeamMember && access.canManageTeam && access.teamId === selected.params.teamId
    },
  })
  await configurePhoneVoiceGrants({ prisma: deps.prisma, sms, actor: selected.actor,
    assuranceResolver: deps.uoaAssuranceResolver,
    numberId: selected.params.id, teamId: selected.params.teamId })
  return { id: selected.params.id }
}

export const SmsNumberSetOwnerInput = z.object({ revision: z.number().int().nonnegative(),
  ownerSubject: z.string().min(1).max(160).nullable() }).strict()

const activeSmsNumberOwners = async (deps: RouteDeps, selected: ManagedSmsNumber) => {
  const team = await resolveUoaRosterTeam(deps.prisma, {
    organizationId: selected.actor.tenant.organizationId, teamId: selected.params.teamId,
  })
  const identity = selected.actor.actionContext.uoaIdentity
  if (!team || !identity) throw new SmsDomainError('PERSONAL_OWNER_UNAVAILABLE')
  let access: ReturnType<typeof withUoaRosterSubjectAssertion> | undefined
  return async (cursor?: string) => {
    access ??= withUoaRosterSubjectAssertion(team, identity, { assuranceResolver: deps.uoaAssuranceResolver })
    return listTeamMembers(team, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }, await access)
  }
}

export const smsNumberGetOwnerCandidates = async (deps: RouteDeps, selected: ManagedSmsNumber, cursor?: string) => {
  const loadPage = await activeSmsNumberOwners(deps, selected)
  const page = await loadPage(cursor)
  return { people: page.items.map(person => ({ subject: person.uoaSub, displayName: person.displayName })),
    nextCursor: page.meta.nextCursor ?? null }
}

export const smsNumberSetOwner = async (deps: RouteDeps, selected: ManagedSmsNumber,
  sms: CommsSmsRuntime, body: z.infer<typeof SmsNumberSetOwnerInput>) => {
  const loadPage = await activeSmsNumberOwners(deps, selected)
  const authorizeOwner = async (subject: string): Promise<boolean> => {
    const cursors = new Set<string>()
    let cursor: string | undefined
    for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
      const page = await loadPage(cursor)
      if (page.items.some((member) => member.uoaSub === subject)) return true
      if (!page.meta.hasMore) return false
      const next = page.meta.nextCursor
      if (!next || cursors.has(next)) break
      cursors.add(next)
      cursor = next
    }
    throw new SmsDomainError('PERSONAL_OWNER_LOOKUP_UNAVAILABLE', 503)
  }
  await setPhoneNumberOwner(sms, await createSmsActor(deps, selected.actor), {
    numberId: selected.params.id, teamId: selected.params.teamId,
    revision: body.revision, ownerSubject: body.ownerSubject, authorizeOwner,
    authorizeTeamManagement: async () => {
      const access = await resolveSelectedTeamManagement(deps.prisma, selected.actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      return access.isTeamMember && access.canManageTeam && access.teamId === selected.params.teamId
    },
  })
  // Reassignment turns calling off in the same number revision. Retire the
  // previous owner's grant and remove Twilio's VoiceUrl before returning.
  await configurePhoneVoiceGrants({ prisma: deps.prisma, sms, actor: selected.actor,
    assuranceResolver: deps.uoaAssuranceResolver,
    numberId: selected.params.id, teamId: selected.params.teamId })
  return { id: selected.params.id }
}

export const smsNumberSetPrepaid = (deps: RouteDeps, selected: ManagedSmsNumber,
  body: z.infer<typeof SmsPrepaidConsentSchema>) =>
  setSmsPrepaidConsent(deps.prisma, selected.actor, selected.params.id,
    selected.params.teamId, body, { assuranceResolver: deps.uoaAssuranceResolver })

export const smsNumberGetPrepaid = async (deps: RouteDeps, selected: ManagedSmsNumber) => {
  if (!selected.allocation.number.smsCapable) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  const acquisition = await deps.prisma.smsOperation.findFirst({ where: {
    numberId: selected.params.id, kind: 'acquire', state: 'succeeded',
  } })
  const machine = createUoaSmsRuntime()
  if (!acquisition || !machine) return { incoming: 'unavailable', outgoing: 'unavailable', reservedCredits: null }
  const hold = await machine.standingStatus(acquisition.id, selected.allocation.id).catch(() => null)
  const incomingOperations = await deps.prisma.smsOperation.findMany({ where: {
    numberId: selected.params.id, kind: 'inbound_receipt', state: { in: ['pending', 'reconciliation',
      'uncollected'] },
    input: { path: ['allocationId'], equals: selected.allocation.id },
  }, select: { state: true } })
  const incomingRecovery = incomingOperations.some((item) => item.state === 'uncollected') ? 'uncollected'
    : incomingOperations.length ? 'pending' : 'clear'
  const operations = await deps.prisma.smsOperation.findMany({ where: { numberId: selected.params.id,
    kind: 'prepaid', state: 'active' }, orderBy: { createdAt: 'desc' } })
  const delegates = await deps.prisma.commsEndpointAgentAccess.findMany({ where: {
    endpointId: selected.allocation.endpointId } })
  const schema = z.object({ grantId: z.string().nullable(), allocationId: z.string(),
    delegateId: z.string().nullable(), delegateRevision: z.string().nullable() })
  const captured = operations.map((item) => schema.parse(item.input)).find((value) => value.grantId
    && value.allocationId === selected.allocation.id && delegates.some((delegate) =>
      delegate.id === value.delegateId && delegate.updatedAt.toISOString() === value.delegateRevision))
  const grant = captured?.grantId && captured.allocationId === selected.allocation.id
    ? await machine.readGrant(captured.grantId).catch(() => null) : null
  return { incoming: hold?.state ?? 'unavailable', outgoing: grant?.state ?? 'unavailable',
    reservedCredits: hold?.reserved_credits ?? null, incomingRecovery }
}

export const smsNumberReconcilePrepaid = async (deps: RouteDeps, selected: ManagedSmsNumber) => {
  if (!selected.allocation.number.smsCapable) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  const receipts = await deps.prisma.smsReceipt.findMany({ where: {
    allocationId: selected.allocation.id, kind: 'inbound',
    id: { in: (await deps.prisma.smsOperation.findMany({ where: {
      numberId: selected.params.id, kind: 'inbound_receipt',
      state: { in: ['pending', 'reconciliation', 'uncollected'] },
      input: { path: ['allocationId'], equals: selected.allocation.id },
    }, orderBy: { createdAt: 'asc' }, take: 20, select: { key: true } })).map((item) => item.key) },
  } })
  // Explicit recovery re-reads UOA provider-backed receipts; ordinary GET never settles a charge.
  for (const receipt of receipts) await recoverSmsInboundFinancialReceipt(deps.prisma, receipt.id)
    .catch(() => { /* Persisted recovery remains visible for the next explicit check. */ })
  return { id: selected.params.id, state: 'checked' }
}

export const SmsNumberSetAgentInput = z.object({ revision: z.number().int().nonnegative(),
  agentId: z.string().uuid().nullable(), mode: z.enum(['on_request', 'draft', 'auto']),
  prepaidConsent: z.boolean().optional() }).strict()

export const smsNumberSetAgent = async (deps: RouteDeps, selected: ManagedSmsNumber,
  body: z.infer<typeof SmsNumberSetAgentInput>) => {
  const { actor, allocation, params } = selected
  if (!allocation.number.smsCapable) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  // Consent is what lets the agent spend the team's prepaid credits. Without UOA's SMS authorities
  // it cannot be recorded, so nothing is written: never an agent made responsible without it.
  const personalHome = allocation.personalOwnerSub ? await personalSmsOwnerHome(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId: params.teamId, ownerSubject: allocation.personalOwnerSub,
  }) : null
  const agentId = body.agentId ?? (body.prepaidConsent ? personalHome?.agentId ?? null : null)
  let prepaid: Parameters<typeof setSmsPrepaidConsent>[5] | null = null
  if (agentId && body.prepaidConsent) {
    const machine = createUoaSmsRuntime()
    if (!machine) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
    prepaid = { machine, assuranceResolver: deps.uoaAssuranceResolver,
      billing: createUoaSmsBilling(await createUoaBillingClient(deps.prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver }),
      actor.tenant.organizationId) }
  }
  const authorize: NonNullable<Parameters<typeof setCommsEndpointAgentAccess>[1]['authorize']> = async (tx) => {
    const live = await resolveSelectedTeamManagement(deps.prisma, actor,
      { assuranceResolver: deps.uoaAssuranceResolver })
    if (!live.isTeamMember || !live.canManageTeam || live.teamId !== params.teamId) return false
    const current = await tx.smsAllocation.findFirst({ where: {
      id: allocation.id, endedAt: null, number: { revision: body.revision,
        status: { notIn: ['released', 'suspended', 'unacquired'] } },
    } })
    if (!current) throw new SmsDomainError('REVISION_CHANGED')
    await retireSmsPrepaidAuthority(tx, params.id, allocation.id, false)
    await tx.smsNumber.update({ where: { id: params.id }, data: { revision: { increment: 1 } } })
    await tx.commsEndpointGrant.upsert({ where: { endpointId_userId: {
      endpointId: allocation.endpointId, userId: actor.actor.actorId,
    } }, create: { endpointId: allocation.endpointId, userId: actor.actor.actorId, role: 'manager',
      grantedByUserId: actor.actor.actorId },
    update: { role: 'manager' } })
    return true
  }
  await setCommsEndpointAgentAccess(deps.prisma, {
    organizationId: actor.tenant.organizationId, endpointId: allocation.endpointId,
    agentId: agentId ?? actor.actor.actorId, mode: agentId ? body.mode : null,
    actorUserId: actor.actor.actorId, sourceActor: actor, authorize, replaceResponder: true,
    beforeEndpointLock: async (tx) => { await lockSmsNumber(tx, params.id) },
  })
  if (prepaid) {
    const updated = await deps.prisma.smsNumber.findUniqueOrThrow({ where: { id: params.id } })
    await setSmsPrepaidConsent(deps.prisma, actor, params.id, params.teamId, {
      revision: updated.revision, idempotencyKey: randomUUID(), reserveCredits: null, authorizeAgent: true,
    }, prepaid)
  }
  return { id: params.id }
}
