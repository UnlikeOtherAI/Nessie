import { Prisma, type PrismaClient } from '@prisma/client'
import type { InternalEventName, InternalEventScopeKind } from '@nessie/schemas'

import { recordTriggerHealthFailureInTransaction } from './trigger-health-transition.js'

/**
 * What an internal-event trigger is scoped to, and the reads and writes that
 * keep the scope honest (docs/standards/internal-events.md → "Scope").
 *
 * `agent_triggers.scope_ref` is a bare uuid with no foreign key, because the
 * kind is polymorphic. So a kind's resolver confirms the object exists in the
 * organisation when a trigger is created, edited or resumed, and the object's
 * own lifecycle write pauses its triggers when it goes away
 * (`pauseInternalEventTriggersForScope`) — nothing cascades.
 */

export type ScopeResolution = { ok: true; label: string | null } | { ok: false; reason: string }

type ScopeResolver = (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; ref: string },
) => Promise<ScopeResolution>

/** One resolver per kind of the closed vocabulary (the `scope_kind` CHECK). */
export const INTERNAL_EVENT_SCOPE_RESOLVERS: Readonly<Record<InternalEventScopeKind, ScopeResolver>> = {
  organization: async (tx, input) => {
    if (input.ref !== input.organizationId) return { ok: false, reason: 'no such organisation' }
    const organization = await tx.organization.findUnique({ where: { id: input.ref },
      select: { name: true, externalOrgId: true } })
    return organization ? { ok: true, label: organization.externalOrgId ? null : organization.name } : { ok: false, reason: 'no such organisation' }
  },
  board_source: async (tx, input) => {
    const source = await tx.boardSource.findFirst({
      where: { id: input.ref, organizationId: input.organizationId, provider: 'github',
        project: { deletedAt: null }, board: { archivedAt: null } },
      select: { name: true, healthState: true },
    })
    return source && source.healthState !== 'paused' ? { ok: true, label: source.name }
      : { ok: false, reason: 'no active GitHub repository source in this organisation' }
  },
  comms_endpoint: async (tx, input) => {
    const endpoint = await tx.commsEndpoint.findFirst({
      where: { id: input.ref, organizationId: input.organizationId },
      select: { label: true, status: true },
    })
    if (!endpoint) return { ok: false, reason: 'no such Clients channel in this organisation' }
    if (endpoint.status === 'disconnected') {
      return { ok: false, reason: `${endpoint.label} is disconnected; reconnect it in Clients › Channels first` }
    }
    return { ok: true, label: endpoint.label }
  },
}

/**
 * The advisory lock one-live-per-scope is decided under: a create, an edit
 * that switches a trigger on and a resume of the same scope take it, so two
 * of them never both see the scope free. The partial unique index
 * `agent_triggers_internal_event_one_live` is the backstop under it.
 */
export const lockInternalEventScope = async (
  tx: Prisma.TransactionClient,
  input: { kind: InternalEventScopeKind; ref: string },
): Promise<void> => {
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ie-scope:${input.kind}:${input.ref}`}, 0))`,
  )
}

export type LiveInternalEventTrigger = {
  id: string
  launchRevision: string
  agentId: string
  config: unknown
  /** Where a `fixed` event's trigger reports (D1), read with it when the fire starts. */
  reportThreadId: string | null
  targetChannelId: string | null
  targetThreadId: string | null
}

/**
 * The enabled, active triggers of one event on one scope: the one read a fire
 * makes. Written as SQL so the partial index's predicate
 * (`enabled = true AND status = 'active'`) is in the statement's own text and
 * the planner can prove it for every plan it caches, generic ones included —
 * a bound parameter there would leave `agent_triggers_internal_event_live_idx`
 * unusable once a plan went generic. With `agentId` it is that agent's only.
 */
export const findLiveInternalEventTriggers = async (
  client: Pick<Prisma.TransactionClient, '$queryRaw'> | PrismaClient,
  input: {
    event: InternalEventName
    scopeKind: InternalEventScopeKind
    scopeRef: string
    agentId?: string
  },
): Promise<LiveInternalEventTrigger[]> => {
  const agent = input.agentId ? Prisma.sql`AND "agent_id" = ${input.agentId}::uuid` : Prisma.empty
  const rows = await client.$queryRaw<Array<LiveInternalEventTrigger & { agentId: string | null }>>(Prisma.sql`
    SELECT "id", "agent_id" AS "agentId", "launch_revision" AS "launchRevision",
           "config", "target_channel_id" AS "targetChannelId",
           "target_thread_id" AS "targetThreadId", "report_thread_id" AS "reportThreadId"
      FROM "agent_triggers"
     WHERE "event_name" = ${input.event}
       AND "scope_kind" = ${input.scopeKind}
       AND "scope_ref" = ${input.scopeRef}::uuid
       AND "enabled" = true
       AND "status" = 'active'
       ${agent}
     ORDER BY "created_at" ASC, "id" ASC
  `)
  // A catalogue trigger always has an agent: a workflow is offered the open form only.
  return rows.flatMap((row) => row.agentId ? [{ ...row, agentId: row.agentId }] : [])
}

/**
 * The scope went away — a Clients channel was disconnected — so every trigger
 * on it that is still switched on stops, with the reason and one health
 * revision each, and its alert, in the transaction of the lifecycle write
 * that removed it. A person resumes one after the scope is back; the resume
 * resolves the scope again and is refused while it is not. Answers the ids of
 * the triggers it stopped.
 */
export const pauseInternalEventTriggersForScope = async (
  tx: Prisma.TransactionClient,
  input: { kind: InternalEventScopeKind; ref: string; reason: 'internal_event_scope_gone'; message: string },
): Promise<string[]> => {
  const triggers = await tx.agentTrigger.findMany({
    where: { scopeKind: input.kind, scopeRef: input.ref, eventName: { not: null }, enabled: true },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  const stopped: string[] = []
  for (const trigger of triggers) {
    const transition = await recordTriggerHealthFailureInTransaction(tx, {
      error: { isReauthorizable: false, message: input.message, reason: input.reason },
      triggerId: trigger.id,
    })
    if (transition) stopped.push(trigger.id)
  }
  return stopped
}
