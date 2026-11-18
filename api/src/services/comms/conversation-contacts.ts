import type { AuthorizedActionContext } from '@nessie/schemas'

import { loadContactRowFacts, type ContactReadDeps } from './contacts/read.js'

/** A conversation's streams, as far as naming its contact needs them. */
export type ContactStreams = {
  id: string
  streams: Array<{ streamId: string; stream: { identityId: string | null } }>
}

/** The conversation's contact: its team, its name and its linked record's stage key. */
export type ConversationContact = {
  id: string; teamId: string; label: string; stage: string | null; company: string | null
}

/**
 * Each conversation's contact, through the identity of its first stream by
 * stream id — the stream the summary names the customer by
 * (contact-identities/api.md §2). Names and stages come from one live read of
 * each linked record, under the viewer.
 */
export const loadConversationContacts = async (
  deps: ContactReadDeps,
  actor: AuthorizedActionContext,
  rows: ContactStreams[],
): Promise<Map<string, ConversationContact | null>> => {
  const identityOf = (row: ContactStreams) => [...row.streams]
    .sort((left, right) => left.streamId.localeCompare(right.streamId))[0]?.stream.identityId ?? null
  const identityIds = rows.flatMap((row) => identityOf(row) ?? [])
  const identities = identityIds.length === 0 ? [] : await deps.prisma.commsContactIdentity.findMany({
    where: { id: { in: identityIds } }, select: { id: true, contactId: true, contact: { select: { teamId: true } } },
  })
  const contactOf = new Map(identities.map((identity) => [identity.id, identity.contactId]))
  const teamOf = new Map(identities.map((identity) => [identity.contactId, identity.contact.teamId]))
  const facts = await loadContactRowFacts(deps, actor, [...new Set(contactOf.values())])
  return new Map(rows.map((row) => {
    const contactId = contactOf.get(identityOf(row) ?? '')
    if (!contactId) return [row.id, null]
    const known = facts.get(contactId)
    return [row.id, {
      id: contactId, teamId: teamOf.get(contactId) ?? '', label: known?.label ?? '', stage: known?.stage ?? null,
      company: known?.company ?? null,
    }]
  }))
}
