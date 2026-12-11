import { consumeActorHumanAuthority, createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema, matchesActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps } from '../human-authority.js'
import { assertChatRoomAccess } from './conversation-voice-authority.js'

type Placement = { runId: string; channelId: string; threadId: string; agentId: string; teamId: string
  organizationId: string; ownerId: string; requesterId: string; requester: unknown; owner: unknown
  bindingId: string; primary: boolean; original: unknown }
const deny = (): never => { throw new HumanAuthorityDeferredError('denied') }
class MissingPlacementAuthority extends HumanAuthorityDeferredError {
  readonly code = 'PA_PRESENCE_OWNER_PROOF_REQUIRED'
  constructor() {
    super('denied')
    this.message = 'This Personal Assistant needs a current placement. Ask its owner to authorize it again.'
  }
}

// A queue payload cannot supply this capability. Every worker attempt recreates
// it from the verified conversation deliveries and the owner's surviving placement.
const presence = Symbol('shared PA run')
type Source = { actor: AuthorizedActionContext; owner: AuthorizedActionContext; requester: AuthorizedActionContext
  placement: Placement; contributors: AuthorizedActionContext[] }
type WithPresence = AuthorizedActionContext & { [presence]?: Source }
export const presenceSourceFor = (actor: AuthorizedActionContext) => {
  const source = (actor as WithPresence)[presence]
  if (!source || !matchesActorAuthorityReference(source.actor, actor)) return undefined
  const { channelId, threadId, agentId } = source.placement
  const action = actor.actionContext
  if (action.channelId !== channelId || action.threadId !== threadId || action.agentId !== agentId
    || (actor.tenant.channelId && actor.tenant.channelId !== channelId)) {
    return undefined
  }
  return source
}

type Reader = Prisma.TransactionClient | PrismaClient
const placementsFor = (db: Reader, runId: string) => db.$queryRaw<Placement[]>`
  SELECT r.id AS "runId", c.id AS "channelId", t.id AS "threadId", r.agent_id AS "agentId",
    d.payload->>'teamId' AS "teamId", c.organization_id AS "organizationId", r.principal_user_id AS "ownerId",
    m.user_id AS "requesterId", d.payload->'requesterOrigin' AS requester, b.placement_authorizer AS owner,
    b.id AS "bindingId", (r.trigger_delivery_id = d.id) AS "primary", r.authorization_origin AS original
  FROM runs r JOIN independent_run_admission_receipts p ON p.run_id = r.id AND p.verified
  JOIN threads t ON t.id = r.thread_id JOIN channels c ON c.id = t.channel_id
  JOIN agents a ON a.id = r.agent_id AND a.agent_kind = 'personal_assistant' AND a.system_managed
    AND a.organization_id = c.organization_id AND a.deleted_at IS NULL
  CROSS JOIN LATERAL (SELECT DISTINCT unnest(p.trigger_delivery_ids || r.drained_trigger_delivery_ids
    || ARRAY[r.trigger_delivery_id]) AS id) contributors
  LEFT JOIN agent_trigger_deliveries d ON d.id = contributors.id AND d.source = 'explicit_human_start'
    AND d.payload->>'kind' = 'conversation_message' AND d.payload->>'principalUserId' = r.principal_user_id::text
    AND d.payload->>'threadId' = t.id::text AND d.payload->>'channelId' = c.id::text
  LEFT JOIN messages m ON m.id = CASE WHEN pg_input_is_valid(d.payload->>'subjectId', 'uuid')
    THEN (d.payload->>'subjectId')::uuid END AND m.thread_id = t.id AND m.role = 'user'
    AND m.user_id::text = d.payload->>'actorId' AND m.agent_id IS NULL AND m.deleted_at IS NULL
  LEFT JOIN agent_bindings b ON b.id::text = d.payload->>'presenceBindingId' AND b.agent_id = a.id
    AND b.channel_id = c.id AND b.principal_user_id = r.principal_user_id
    AND EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = b.principal_user_id)
    AND EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = m.user_id)
  WHERE r.id = ${runId}::uuid AND r.principal_user_id IS NOT NULL AND c.system_channel_type IS NULL
    AND c.deleted_at IS NULL AND c.archived_at IS NULL AND NOT c.admin_only_posting
    AND EXISTS (SELECT 1 FROM messages root WHERE root.id = r.trigger_message_id
      AND root.id::text = (SELECT payload->>'subjectId' FROM agent_trigger_deliveries WHERE id = r.trigger_delivery_id))
    AND launch_run_contributors_current(r.id)`

const admitPerson = async (deps: WorkerHumanAuthorityDeps, raw: unknown, userId: string, row: Placement) => {
  const parsed = AuthorizedActionContextSchema.safeParse(raw)
  if (!parsed.success) return deny()
  const actor = parsed.data
  if (actor.actor.actorType !== 'user' || actor.actor.actorId !== userId || actor.tenant.teamId !== row.teamId
    || actor.tenant.organizationId !== row.organizationId
    || (actor.actionContext.uoaIdentity && !actor.actionContext.uoaIdentity.assuranceCredentialId)) return deny()
  const admission = deps.humanAuthorityAdmission ?? createUoaHumanAdmission(deps.prisma,
    { assuranceResolver: deps.uoaAssuranceResolver })
  const prepared = await prepareActorHumanAuthority(admission, actor, { fresh: true })
  if (prepared.decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
  if (!prepared.actorContext || prepared.decision.status !== 'allowed') return deny()
  await assertChatRoomAccess(deps.prisma, { ...row, userId }, prepared.actorContext, prepared.decision.entitlements)
  return prepared.actorContext
}

export const admitSharedPresence = async (deps: WorkerHumanAuthorityDeps, actor: WithPresence, runId: string) => {
  let active: Source | undefined
  const contributors: AuthorizedActionContext[] = []
  const rows = await placementsFor(deps.prisma, runId)
  for (const row of rows) {
    if (!row.bindingId || !row.owner) throw new MissingPlacementAuthority()
    if (!row.requester || !row.requesterId
      || row.ownerId !== actor.actionContext.effectiveUserId
      || !matchesActorAuthorityReference(row.original, actor)) {
      return deny()
    }
    const requester = await admitPerson(deps, row.requester, row.requesterId, row)
    const owner = await admitPerson(deps, row.owner, row.ownerId, row)
    contributors.push(requester)
    if (row.primary) {
      if (actor.actor.actorId !== row.requesterId || actor.actor.actorType !== 'user') return deny()
      const exact = { ...requester, actionContext: { ...requester.actionContext,
        effectiveUserId: actor.actionContext.effectiveUserId } }
      if (!matchesActorAuthorityReference(exact, actor)) return deny()
      active = { actor: AuthorizedActionContextSchema.parse(actor), owner, requester, placement: row, contributors }
    }
  }
  if (!active) return deny()
  const decision = await consumePresencePeople(deps.prisma, active)
  actor[presence] = active
  if (!presenceSourceFor(actor)) {
    delete actor[presence]
    return deny()
  }
  return decision
}

export const clearPresenceSource = (actor: WithPresence) => { delete actor[presence] }

export const consumePresencePeople = async (db: Reader, source: Source) => {
  const rows = await placementsFor(db, source.placement.runId)
  if (rows.length !== source.contributors.length || !rows.every(row =>
    row.bindingId === source.placement.bindingId && matchesActorAuthorityReference(row.owner, source.owner)
      && source.contributors.some(actor => matchesActorAuthorityReference(row.requester, actor)))) return deny()
  const consume = async (person: AuthorizedActionContext) => {
    const proof = await consumeActorHumanAuthority(db, person)
    if (proof.status !== 'allowed') throw new HumanAuthorityDeferredError(
      proof.status === 'expired' || proof.status === 'unavailable' ? 'unavailable' : 'denied')
    return proof
  }
  for (const actor of source.contributors) await consume(actor)
  return consume(source.owner)
}

export const lockPresencePublication = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext) => {
  const source = presenceSourceFor(actor)
  if (!source) return deny()
  const { bindingId, channelId } = source.placement
  const people = [...source.contributors, source.owner].map(person => person.actor.actorId)
  await tx.$queryRaw`SELECT b.id FROM agent_bindings b JOIN channel_members m ON m.channel_id = b.channel_id
    WHERE b.id = ${bindingId}::uuid AND m.channel_id = ${channelId}::uuid AND m.user_id = ANY(${people}::uuid[])
    ORDER BY m.user_id FOR SHARE OF b, m`
  await consumePresencePeople(tx, source)
}
