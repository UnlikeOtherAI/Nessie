import type { AgentDelegation, Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { type PgRealtimeTransport, prepareActorHumanAuthority, consumeActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AgentSpecialistError, OutcomeJobError, prepareSpecialistAuthorizer, type SpecialistAuthorityDeps } from '@nessie/team-admin'
import { delegationViewerActor, DelegationReadDenied } from './records.js'

type Db = PrismaClient | Prisma.TransactionClient
export type DelegationAuthorityDeps = {
  humanAuthority?: HumanAuthorityAdmission; realtimeTransport?: PgRealtimeTransport;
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
    if (current.decision.status !== 'allowed' || !current.actorContext) throw new DelegationReadDenied('SPECIALIST_SOURCE_REVOKED')
    actorContext = current.actorContext
  } else if (actorContext.actionContext.uoaIdentity) throw new Error('SPECIALIST_AUTHORITY_UNAVAILABLE')
  let enlistment: SpecialistAuthorityDeps = { humanAuthority: admission }
  if (record.kind === 'specialist' && !record.outcomeJobId) {
    if (!record.relationshipId) throw new DelegationReadDenied('SPECIALIST_ENLISTMENT_REVOKED')
    const row = await prisma.agentSpecialist.findFirst({ where: { id: record.relationshipId, enabled: true,
      organizationId: record.organizationId, coordinatorAgentId: record.coordinatorAgentId,
      specialistAgentId: record.targetAgentId } })
    if (!row) throw new DelegationReadDenied('SPECIALIST_ENLISTMENT_REVOKED')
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
    || decision.status !== 'expired')) throw new DelegationReadDenied('SPECIALIST_SOURCE_REVOKED')
  return { actorContext: source.actorContext, enlistment: source.enlistment }
}

export const specialistAuthorityUnavailable = (error: unknown) => error instanceof Error
  && (error.message === 'SPECIALIST_AUTHORITY_UNAVAILABLE'
    || 'code' in error && error.code === 'SPECIALIST_AUTHORITY_UNAVAILABLE')

/** Only a definitive product refusal can consume a pending result. Network,
 * database and authority readiness errors leave it available for retry. */
export const delegationAccessDenied = (error: unknown) => error instanceof DelegationReadDenied
  || ((error instanceof AgentSpecialistError || error instanceof OutcomeJobError)
    && [403, 404, 409].includes(error.statusCode))
