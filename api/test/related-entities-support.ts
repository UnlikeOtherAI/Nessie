import { randomUUID } from 'node:crypto'

import {
  relatedEntities, RelatedEntityNotFoundError, type RelatedContinuation, type RelatedGroupEntry,
} from '@nessie/retrieval'
import type { AuthorizedActionContext, RelatedGroup } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'

import { personRelatedSeeds, relatedViewer, type PersonRelatedServices } from '../src/services/entity-related-readers.js'
import {
  createTicket, readerFor, type LinkedTicketsWorld, type Person,
} from './task-document-links-tickets-support.js'

/**
 * Helpers for the Related reads' database suites: the same organisation, teams,
 * projects and people as the document–ticket suite, plus rooms and messages.
 * Readers run through the real service (`relatedEntities`) and the real seed
 * and group readers the route uses, so a test fails where the route would.
 */

export const actorOf = (world: LinkedTicketsWorld, person: Person, team: 'a' | 'b'): AuthorizedActionContext => {
  const admin = person === 'owen'
  return {
    actionContext: { requestId: `related-${person}`, teamId: world.teams[team] },
    actor: { actorId: world.users[person], actorType: 'user', roles: [admin ? 'owner' : 'member'] },
    tenant: { organizationId: world.organizationId, projectId: world.projects.launch, teamId: world.teams[team] },
  } as unknown as AuthorizedActionContext
}

const personDisplays = { resolve: async () => [] } as unknown as LivePersonDisplayResolver

export const servicesFor = async (
  world: LinkedTicketsWorld, person: Person, team: 'a' | 'b',
): Promise<PersonRelatedServices> => {
  const context = await readerFor(world, person, team)
  return {
    prisma: world.prisma, actor: actorOf(world, person, team), personDisplays,
    mayReadDocuments: async () => true, documentContext: async () => context,
  }
}

/** A codec that keeps payloads in memory, as the route's sealed one does in effect. */
export const memoryCodec = () => {
  const store = new Map<string, RelatedContinuation>()
  return {
    seal: (payload: RelatedContinuation) => {
      const token = `c${store.size}`
      store.set(token, payload)
      return token
    },
    open: (token: string): unknown => {
      const payload = store.get(token)
      if (!payload) throw new Error('does not open')
      return payload
    },
  }
}

export type WalkedPage = { titles: string[]; more: boolean; state: RelatedGroup['state'] }

/** Every page of one group for one viewer, as sent, or `not_found` when the seed is not theirs to name. */
export const walkGroup = async (
  world: LinkedTicketsWorld, person: Person, team: 'a' | 'b',
  seed: { kind: 'ticket' | 'document' | 'crm_record'; id: string }, group: string, readers: RelatedGroupEntry[],
  limit = 20,
): Promise<WalkedPage[] | 'not_found'> => {
  const services = await servicesFor(world, person, team)
  const codec = memoryCodec()
  const pages: WalkedPage[] = []
  let cursor: string | undefined
  for (;;) {
    let result
    try {
      result = await relatedEntities({
        viewer: relatedViewer(services.actor), seed, links: [group], limit, ...(cursor ? { cursor } : {}),
        seeds: personRelatedSeeds(services), readers, continuation: codec,
      })
    } catch (error) {
      if (error instanceof RelatedEntityNotFoundError) return 'not_found'
      throw error
    }
    const [entry] = result.groups
    if (!entry) return pages
    pages.push({
      state: entry.state,
      titles: entry.state === 'found' ? entry.cards.map((card) => card.title) : [],
      more: entry.state === 'found' ? entry.more : false,
    })
    if (entry.state !== 'found' || !entry.next) return pages
    cursor = entry.next
  }
}

export { createTicket, randomUUID }
