import type { AgentDelegation, Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority, consumeActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { prepareSpecialistAuthorizer, type SpecialistAuthorityDeps } from '@nessie/team-admin'
import { delegationViewerActor } from './records.js'

type Db = PrismaClient | Prisma.TransactionClient
export type DelegationAuthorityDeps = { humanAuthority?: HumanAuthorityAdmission;
  prepared?: PreparedDelegationAuthority; sourceActor?: AuthorizedActionContext }
declare const brand: unique symbol
export type PreparedDelegationAuthority = { readonly [brand]: true }
// These opaque operation receipts must never survive serialization or authorize another process.
// eslint-disable-next-line no-restricted-syntax -- Process-local receipt authenticity, not a durable authority store.
const sources = new WeakMap<PreparedDelegationAuthority, { binding: string; actorContext: AuthorizedActionContext;
  enlistment: SpecialistAuthorityDeps }>()
const binding = (record: AgentDelegation) => JSON.stringify([record.id, record.actorContext,
  record.organizationId, record.requestingUserId, record.kind, record.relationshipId, record.outcomeJobId,
  record.coordinatorAgentId, record.targetAgentId, record.parentRunId, record.rootRunId])

export async function prepareDelegationAuthority(prisma: PrismaClient, record: AgentDelegation,
  admission?: HumanAuthorityAdmission): Promise<PreparedDelegationAuthority> {
  if (!('$transaction' in prisma)) throw new Error('SPECIALIST_AUTHORITY_UNAVAILABLE')
  let actorContext = delegationViewerActor(AuthorizedActionContextSchema.parse(record.actorContext))
  if (actorContext.tenant.organizationId !== record.organizationId
    || actorContext.actor.actorId !== record.requestingUserId) throw new Error('SPECIALIST_SOURCE_MISMATCH')
  if (admission) {
    const current = await prepareActorHumanAuthority(admission, actorContext)
    if (current.decision.status === 'unavailable') throw new Error('SPECIALIST_AUTHORITY_UNAVAILABLE')
    if (current.decision.status !== 'allowed' || !current.actorContext) throw new Error('SPECIALIST_SOURCE_REVOKED')
    actorContext = current.actorContext
  } else if (actorContext.actionContext.uoaIdentity) throw new Error('SPECIALIST_AUTHORITY_UNAVAILABLE')
  let enlistment: SpecialistAuthorityDeps = { humanAuthority: admission }
  if (record.kind === 'specialist' && !record.outcomeJobId) {
    const row = await prisma.agentSpecialist.findFirst({ where: { id: record.relationshipId ?? '', enabled: true,
      organizationId: record.organizationId, coordinatorAgentId: record.coordinatorAgentId,
      specialistAgentId: record.targetAgentId } })
    if (!row) throw new Error('SPECIALIST_ENLISTMENT_REVOKED')
    enlistment = { humanAuthority: admission,
      prepared: await prepareSpecialistAuthorizer(prisma, row.enlistmentActorContext,
      JSON.stringify([row.id, row.revision, row.enlistmentActorContext]), admission) }
  } else if (record.kind === 'specialist' && record.outcomeJobId) {
    const job = await prisma.outcomeJob.findUniqueOrThrow({ where: { id: record.outcomeJobId } })
    const row = job.approvedSetupRevisionId ? await prisma.outcomeJobSetupRevision.findUnique({
      where: { id: job.approvedSetupRevisionId } }) : null
    if (row?.approvedActorContext) enlistment = { humanAuthority: admission,
      prepared: await prepareSpecialistAuthorizer(prisma,
      row.approvedActorContext, JSON.stringify([row.id, row.approvedAt, row.approvedActorContext]), admission) }
  }
  const value = Object.freeze(Object.create(null)) as PreparedDelegationAuthority
  sources.set(value, { binding: binding(record), actorContext, enlistment })
  return value
}

export async function consumeDelegationAuthority(db: Db, record: AgentDelegation,
  prepared?: PreparedDelegationAuthority) {
  const source = prepared && sources.get(prepared)
  if (!source || source.binding !== binding(record)) throw new Error('SPECIALIST_SOURCE_MISMATCH')
  const decision = await consumeActorHumanAuthority(db, source.actorContext)
  if (decision.status === 'unavailable' || decision.status === 'expired'
    && source.actorContext.actionContext.uoaIdentity) throw new Error('SPECIALIST_AUTHORITY_UNAVAILABLE')
  if (decision.status !== 'allowed' && (source.actorContext.actionContext.uoaIdentity
    || decision.status !== 'expired')) throw new Error('SPECIALIST_SOURCE_REVOKED')
  return { actorContext: source.actorContext, enlistment: source.enlistment }
}

export const specialistAuthorityUnavailable = (error: unknown) => error instanceof Error
  && (error.message === 'SPECIALIST_AUTHORITY_UNAVAILABLE'
    || 'code' in error && error.code === 'SPECIALIST_AUTHORITY_UNAVAILABLE')
