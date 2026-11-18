import type { PrismaClient } from '@prisma/client'
import { RememberRequestError } from '@nessie/memory'
import type { AuthorizedActionContext, SupervisedMemory, SupervisedMemoryService } from '@nessie/schemas'
import { listSupervisedRooms, supervisorsMayReadThreadWhere } from '@nessie/team-admin'

import type { AgentMemoriesDeps } from './agent-memories.js'

/**
 * What agents remembered about a supervised member in the memory service,
 * for the supervisors' read (docs/standards/member-supervision.md → "What
 * agents remembered"). The arm decides the places, exactly as it decides the
 * conversations: the member's readable rooms in the selected team, less any
 * room one of whose conversations a safeguarding case withholds. They are the
 * only scope keys sent, so the service's own indexed source filter — the gate
 * every Memories read uses — returns nothing learned anywhere else. A record
 * says nothing of when it was learned, so only a room that is readable from
 * its beginning is asked about: one that held an agent before the team marked
 * the member (their own assistant's conversation, most often) could give back
 * what they said before the notice was there.
 *
 * Only team-shared records are read. A record kept for the member personally
 * belongs to the member's own cohort, which the service authorizes for that
 * person alone; the supervisor reads it neither here nor anywhere. A record
 * admitted from a Nessie thought (`nessie-thought:<id>`) is the copy of a
 * memory the read already lists from Nessie's store, so it is left out.
 */

const THOUGHT_RECORD_PREFIX = 'nessie-thought:'
/** The agents asked, and the records taken from each: a person's recent memories, not an archive. */
const AGENT_LIMIT = 12
const PER_AGENT_LIMIT = 30

type Scope = { organizationId: string; teamId: string; memberUserId: string }

export const listSupervisedRememberedMemories = async (
  deps: Pick<AgentMemoriesDeps, 'client' | 'connection'> & { prisma: PrismaClient },
  actor: AuthorizedActionContext,
  scope: Scope,
): Promise<{ items: SupervisedMemory[]; memoryService: SupervisedMemoryService }> => {
  const identity = actor.actionContext.uoaIdentity
  if (!deps.client || !deps.connection || !identity) return { items: [], memoryService: 'not_configured' }
  const rooms = await listSupervisedRooms(deps.prisma, scope)
  const withheldRooms = new Set((await deps.prisma.thread.findMany({
    where: { channelId: { in: rooms.map((room) => room.id) }, NOT: supervisorsMayReadThreadWhere },
    select: { channelId: true },
  })).map((thread) => thread.channelId))
  const places = rooms.filter((room) => room.readableSinceItBegan && !withheldRooms.has(room.id))
  if (places.length === 0) return { items: [], memoryService: 'read' }
  const agents = new Map(places.flatMap((room) => room.agents.map((agent) => [agent.id, agent] as const)))
  const scopeKeys = places.map((room) => `channel:${room.id}`)
  try {
    const answers = await Promise.all([...agents.values()].slice(0, AGENT_LIMIT).map(async (agent) => {
      const found = await deps.client!.human('discover', {
        filters: { scopeKeys },
        limit: PER_AGENT_LIMIT,
        mode: 'inspection',
        query: '',
        scope: 'shared',
      }, { actor, agentId: agent.id, destinationId: `knowledge:${agent.id}` })
      return found.descriptors
        .filter((descriptor) => descriptor.cohort.scope === 'shared'
          && descriptor.state === 'active'
          && descriptor.cohort.organizationId === identity.organizationId
          && descriptor.cohort.teamId === identity.teamId
          && descriptor.teamId === identity.teamId
          && !descriptor.recordId.startsWith(THOUGHT_RECORD_PREFIX))
        .map((descriptor): SupervisedMemory => ({
          id: descriptor.revisionId,
          text: descriptor.descriptor,
          agent,
          channelId: null,
          createdAt: null,
          source: 'memory_service',
        }))
    }))
    const seen = new Set<string>()
    return {
      items: answers.flat().filter((item) => !seen.has(item.id) && Boolean(seen.add(item.id))),
      memoryService: 'read',
    }
  } catch (error) {
    if (error instanceof RememberRequestError) return { items: [], memoryService: 'unavailable' }
    throw error
  }
}
