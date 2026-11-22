import type { CommsContact, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyReply } from 'fastify'
import { visibleCommsTeamIds } from '../access.js'
import { ContactActionError, contactNotFound, sendContactActionError } from './errors.js'

/**
 * Who may see and act on a contact (contact-identities/api.md §4). Reading is
 * the team's: a contact is visible iff its Clients team is one the caller may
 * see. Acting — link, unlink, merge, unmerge, split, dismiss, reopen, retry —
 * needs `manager` on every endpoint any of the contact's identities was
 * reached through, the standing that assigns a conversation today.
 */

/** The contact when its team is one the caller may see, else null. */
export const loadVisibleContact = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  contactId: string,
  teamIds?: string[],
): Promise<CommsContact | null> => {
  const visible = teamIds ?? await visibleCommsTeamIds(prisma, actor)
  if (visible.length === 0) return null
  return prisma.commsContact.findFirst({
    where: { id: contactId, organizationId: actor.tenant.organizationId, teamId: { in: visible } },
  })
}

export type ContactEndpoint = { id: string; label: string }

export type ContactStanding = {
  canAct: boolean
  /** The endpoints the caller is not a manager of; named by a refusal. */
  missing: ContactEndpoint[]
}

/** The endpoints each contact's identities arrived through. */
export const contactEndpoints = async (
  prisma: Pick<PrismaClient, 'commsContactIdentity'>,
  contactIds: string[],
): Promise<Map<string, ContactEndpoint[]>> => {
  const identities = contactIds.length === 0 ? [] : await prisma.commsContactIdentity.findMany({
    where: { contactId: { in: contactIds } },
    select: { contactId: true, streams: { select: { endpoint: { select: { id: true, label: true } } } } },
  })
  const byContact = new Map<string, Map<string, ContactEndpoint>>()
  for (const identity of identities) {
    const endpoints = byContact.get(identity.contactId) ?? new Map<string, ContactEndpoint>()
    for (const { endpoint } of identity.streams) endpoints.set(endpoint.id, endpoint)
    byContact.set(identity.contactId, endpoints)
  }
  return new Map(contactIds.map((id) => [id, [...(byContact.get(id)?.values() ?? [])]]))
}

/** The caller's standing on each contact, in one pass over their endpoints. */
export const contactStandings = async (
  prisma: Pick<PrismaClient, 'commsContactIdentity' | 'commsEndpointGrant'>,
  actor: AuthorizedActionContext,
  contactIds: string[],
): Promise<Map<string, ContactStanding>> => {
  const endpoints = await contactEndpoints(prisma, contactIds)
  const allIds = [...new Set([...endpoints.values()].flat().map((endpoint) => endpoint.id))]
  const managed = actor.actor.actorType !== 'user' || allIds.length === 0 ? new Set<string>()
    : new Set((await prisma.commsEndpointGrant.findMany({
      where: { endpointId: { in: allIds }, userId: actor.actor.actorId, role: 'manager' },
      select: { endpointId: true },
    })).map((grant) => grant.endpointId))
  return new Map(contactIds.map((id) => {
    const reached = endpoints.get(id) ?? []
    const missing = reached.filter((endpoint) => !managed.has(endpoint.id))
    // A contact reached through no endpoint names nobody who may act for it.
    return [id, { canAct: reached.length > 0 && missing.length === 0, missing }]
  }))
}

/** The standing to act on every one of these contacts together, as a merge needs. */
export const combinedStanding = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  contactIds: string[],
): Promise<ContactStanding> => {
  const standings = [...(await contactStandings(prisma, actor, contactIds)).values()]
  const missing = new Map(standings.flatMap((standing) => standing.missing).map((endpoint) =>
    [endpoint.id, endpoint]))
  return { canAct: standings.every((standing) => standing.canAct), missing: [...missing.values()] }
}

/** 403 naming the endpoints the caller would need to manage. */
export const contactForbidden = (standing: ContactStanding) =>
  new ContactActionError(
    403, 'CONTACT_FORBIDDEN',
    standing.missing.length > 0
      ? `Only a manager of ${standing.missing.map((endpoint) => endpoint.label).join(', ')} can change this contact.`
      : 'Only a manager of the contact’s channels can change this contact.',
    { endpoints: standing.missing },
  )

export const sendContactForbidden = (reply: FastifyReply, standing: ContactStanding) => {
  sendContactActionError(reply, contactForbidden(standing))
  return reply
}

export const loadActionableContact = async (prisma: PrismaClient, actor: AuthorizedActionContext, id: string) => {
  const contact = await loadVisibleContact(prisma, actor, id)
  if (!contact) throw contactNotFound()
  const standing = (await contactStandings(prisma, actor, [id])).get(id)!
  if (!standing.canAct) throw contactForbidden(standing)
  return contact
}
