import type { PrismaClient, TaskEvent } from '@prisma/client'
import { TICKET_WORK_ACTIVITY_EVENT_TYPES, TicketWorkActivityPayloadSchema,
  type TicketWorkHistoryEntry } from '@nessie/schemas'
import { readTicketActorDisplay, type TicketPersonNames } from './ticket-actor-display.js'

export type WorkViewer = {
  organizationId: string; teamId: string; viewerUserId?: string; personNames?: TicketPersonNames
}

export const actorDisplays = (prisma: PrismaClient, input: WorkViewer, agentIds: readonly string[]) =>
  readTicketActorDisplay(prisma, { organizationId: input.organizationId, teamId: input.teamId,
    viewerUserId: input.viewerUserId ?? null, agentIds, personNames: input.personNames ?? (async () => new Map()) })

const HISTORY_LIMIT = 12

/**
 * The ticket's `work_*` activity, newest first: each start, park, resume and
 * end, with its reason and who caused it — a person by name, an agent by its
 * name, or nobody when the platform acted on its own.
 */
export const loadWorkHistory = async (
  prisma: PrismaClient, taskId: string, input: WorkViewer,
): Promise<TicketWorkHistoryEntry[]> => {
  const rows = await prisma.taskEvent.findMany({
    where: { taskId, eventType: { in: [...TICKET_WORK_ACTIVITY_EVENT_TYPES] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: HISTORY_LIMIT,
    select: { id: true, eventType: true, payload: true, createdAt: true },
  })
  return presentWorkHistory(prisma, rows, input)
}

export const presentWorkHistory = async (
  prisma: PrismaClient, rows: Pick<TaskEvent, 'id' | 'createdAt' | 'eventType' | 'payload'>[], input: WorkViewer,
): Promise<TicketWorkHistoryEntry[]> => {
  const parsed = rows.flatMap((row) => {
    const payload = TicketWorkActivityPayloadSchema.safeParse(row.payload)
    const eventType = TICKET_WORK_ACTIVITY_EVENT_TYPES.find((type) => type === row.eventType)
    return payload.success && eventType ? [{ row, eventType, payload: payload.data }] : []
  })
  const agentIds = new Set(parsed.map(({ payload }) => payload.agentId))
  const userIds = new Set<string>()
  for (const { payload } of parsed) {
    if (payload.by?.startsWith('agent:')) agentIds.add(payload.by.slice('agent:'.length))
    else if (payload.by && !payload.by.includes(':')) userIds.add(payload.by)
  }
  const actors = await actorDisplays(prisma, input, [...agentIds])
  const userName = input.personNames ? await input.personNames([...userIds]) : new Map<string, string>()
  return parsed.flatMap(({ row, eventType, payload }) => {
    const actor = actors.get(payload.agentId)
    if (!actor || actor.kind === 'unavailable') return []
    const byActor = payload.by?.startsWith('agent:') ? actors.get(payload.by.slice('agent:'.length)) : undefined
    const byName = byActor?.kind === 'agent' ? byActor.name
      : byActor?.kind === 'delegated' ? byActor.owner.name
        : payload.by?.startsWith('source:') ? 'The connected board'
          : payload.by && !payload.by.includes(':') ? userName.get(payload.by) ?? null : null
    return [{
      id: row.id, eventType,
      agentName: actor.kind === 'agent' ? actor.name : actor.owner.name ?? '',
      ...(actor.kind === 'delegated' ? { delegatedOwner: actor.owner } : {}),
      status: payload.status, reason: actor.kind === 'delegated' ? null : payload.reason,
      ...(actor.kind === 'agent' && payload.previousReason ? { previousReason: payload.previousReason } : {}),
      byName,
      ...(byActor?.kind === 'delegated' ? { byDelegatedOwner: byActor.owner } : {}),
      at: row.createdAt.toISOString(),
    }]
  })
}
