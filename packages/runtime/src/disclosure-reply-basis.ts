import { delegatedSystemDmMemberId } from '@nessie/schemas'

import type { BasisScopeRow } from './disclosure-predicate.js'

/**
 * The disclosure basis a message carries into a destination: the consumed
 * sources that destination does not already imply.
 *
 * Shared by the worker (every reply a run writes) and the API (a DeepWater
 * research run's viewer predicate re-derives it against the origin thread's
 * live chain), so "what does this room already imply" has one answer. Two
 * implementations would drift, and a drift here is a leak.
 *
 * Structural: it compares scope identifiers, never message content.
 */

/**
 * The scope chain a destination surface sits on. Every channel carries a
 * complete, non-nullable chain (organisation → project → team → channel);
 * `@nessie/memory`'s `DestinationScopeChain` is the same shape.
 */
export type DisclosureDestinationChain = {
  organizationId: string
  projectId: string
  teamId: string
  channelId: string
  /**
   * The one person who can read this destination, when that is structural
   * (`soleReaderOfChannel`). Their own `user` scope restricts nothing here: a
   * reply built from their mail, in their own assistant's DM, reaches them and
   * nobody else either way. Absent wherever a second reader is possible.
   */
  soleReaderUserId?: string | null
  /**
   * The teams that sole reader belongs to when the reply is written
   * (`resolveSoleReaderTeamIds`). The assistant reads as that person, so a
   * team's material it reached — a team connector such as DeepCRM, the team's
   * knowledge — is material they reach too. Ignored without `soleReaderUserId`:
   * one member's teams say nothing about a room somebody else can read.
   */
  soleReaderTeamIds?: readonly string[]
}

/**
 * The person who is a channel's whole read audience, or null.
 *
 * Only a delegated system DM qualifies — the Personal Assistant's, or a global
 * agent's home — because nobody can join one: `canModifyChannel` refuses every
 * system channel, a new member is placed in standard rooms only, and bootstrap
 * keeps exactly its owner. Even so the answer needs two proofs: the DM's key
 * names the person, and its live membership is that person alone (`members`
 * needs at most two rows to tell). A DM that has somehow gained a second
 * member keeps every restriction.
 */
export const soleReaderOfChannel = (channel: {
  dmKey?: string | null
  members: ReadonlyArray<{ userId: string }>
  organizationId: string
  systemChannelType?: string | null
}): string | null => {
  const owner = delegatedSystemDmMemberId(channel)
  return owner !== null && channel.members.length === 1 && channel.members[0]?.userId === owner
    ? owner
    : null
}

/** The destination chain of a channel row, sole reader included. */
export const disclosureDestinationOf = (channel: {
  dmKey?: string | null
  id: string
  members: ReadonlyArray<{ userId: string }>
  organizationId: string
  projectId: string
  systemChannelType?: string | null
  teamId: string
}): DisclosureDestinationChain => ({
  channelId: channel.id,
  organizationId: channel.organizationId,
  projectId: channel.projectId,
  soleReaderUserId: soleReaderOfChannel(channel),
  teamId: channel.teamId,
})

const scopeKey = (scope: BasisScopeRow): string => `${scope.scopeType}:${scope.scopeId}`

/** Subtract scopes already implied by a destination or another exact audience. */
export const subtractImpliedScopes = (
  consumed: readonly BasisScopeRow[],
  impliedScopes: readonly BasisScopeRow[],
): BasisScopeRow[] => {
  const implied = new Set(impliedScopes.map(scopeKey))
  const basis: BasisScopeRow[] = []
  const seen = new Set<string>()

  for (const scope of consumed) {
    const key = scopeKey(scope)
    if (implied.has(key) || seen.has(key)) {
      continue
    }
    seen.add(key)
    basis.push(scope)
  }

  return basis
}

/**
 * Scope type for a hosted agent mailbox. A read of stored mail stamps
 * `email:{mailboxId}` so the send gate can tell "answered from this
 * correspondence" apart from "answered from a private space and then mailed it
 * outside".
 */
export const EMAIL_SCOPE_TYPE = 'email'

export const emailMailboxScope = (mailboxId: string): BasisScopeRow => ({
  scopeId: mailboxId,
  scopeType: EMAIL_SCOPE_TYPE,
})

/**
 * The scopes a destination surface implies by its own chain, its agent
 * bindings and its sole reader. A source at one of these is not privileged
 * *here* — everyone who can see this room can already reach it — so it never
 * enters a basis.
 */
const impliedByDestination = (
  destination: DisclosureDestinationChain,
  boundAgentIds: readonly string[],
  /**
   * A hosted mailbox whose backing channel this destination *is*. Reading the
   * conversation an agent is answering is not privileged in the room that
   * exists to discuss it — without this, every email run would be restricted
   * relative to its own operations thread, which would suppress its live
   * stream and force an approval on every single reply.
   */
  impliedEmailMailboxId?: string | null,
): BasisScopeRow[] => [
  { scopeId: destination.organizationId, scopeType: 'organization' },
  { scopeId: destination.projectId, scopeType: 'project' },
  { scopeId: destination.teamId, scopeType: 'team' },
  { scopeId: destination.channelId, scopeType: 'channel' },
  ...(destination.soleReaderUserId
    ? [
      { scopeId: destination.soleReaderUserId, scopeType: 'user' },
      ...(destination.soleReaderTeamIds ?? []).map((scopeId) => ({ scopeId, scopeType: 'team' })),
    ]
    : []),
  ...boundAgentIds.map((scopeId) => ({ scopeId, scopeType: 'agent' })),
  ...(impliedEmailMailboxId
    ? [emailMailboxScope(impliedEmailMailboxId)]
    : []),
]

/**
 * The disclosure basis of a reply: the consumed sources the destination does not
 * already imply.
 *
 * Empty for the overwhelming majority of runs — an agent answering from
 * organization knowledge in an organization channel consumed nothing the room
 * lacks — and an empty basis means the reply is unrestricted and costs nothing
 * to store or evaluate.
 */
export const computeReplyBasis = (
  consumed: readonly BasisScopeRow[],
  destination: DisclosureDestinationChain,
  boundAgentIds: readonly string[],
  impliedEmailMailboxId?: string | null,
): BasisScopeRow[] =>
  subtractImpliedScopes(
    consumed,
    impliedByDestination(destination, boundAgentIds, impliedEmailMailboxId),
  )
