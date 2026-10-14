import {
  delegatedSystemDmMemberId,
  parsePrivateAgentHomeKey,
  parseSharedAgentDmKey,
} from '@nessie/schemas'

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
 * chain (organisation → optional project → team → channel);
 * Clients activity rooms imply their own team and channel, without a project;
 * `@nessie/memory`'s `DestinationScopeChain` is the same shape.
 */
export type DisclosureDestinationChain = {
  organizationId: string
  projectId: string | null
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
   * That sole reader's team and project scopes when the reply is written
   * (`resolveSoleReaderScopes`). The agent reads as that person, so a team's
   * or project's material it reached — a team connector such as DeepCRM, a
   * project's documents — is material they reach too. Ignored without
   * `soleReaderUserId`: one member's reach says nothing about a room somebody
   * else can read. Only `team` and `project` rows count; a private room's
   * `channel` scope still restricts, so what was built from a room they later
   * leave is withheld from them.
   */
  soleReaderScopes?: readonly BasisScopeRow[]
}

type SoleReaderChannel = {
  dmKey?: string | null
  organizationId: string
  systemChannelType?: string | null
}

/**
 * A private agent's home, `agent:{org}:{owner}:{agent}` on an ordinary DM. The
 * database holds it to exactly its owner: the deferred constraint trigger
 * `channel_members_private_agent_home_owner_trg` refuses any other membership
 * of an `agent:` key.
 */
const privateAgentHomeOwnerId = (channel: SoleReaderChannel): string | null => {
  if (channel.systemChannelType) return null
  const home = parsePrivateAgentHomeKey(channel.dmKey)
  return home?.organizationId === channel.organizationId ? home.ownerUserId : null
}

/**
 * One person's DM with one shared agent, `{org}:{team}:{person}:agent:{agent}`.
 * The same deferred constraint trigger holds it to exactly that person: no
 * route adds anyone to a DM, and the database refuses whatever else tries.
 */
const sharedAgentDmMemberId = (channel: SoleReaderChannel): string | null => {
  if (channel.systemChannelType) return null
  const dm = parseSharedAgentDmKey(channel.dmKey)
  return dm?.organizationId === channel.organizationId ? dm.userId : null
}

/**
 * The person a room's key names as its only possible reader, before its
 * membership is checked — the Personal Assistant's DM, a global agent's home,
 * a private agent's home, or a person's DM with a shared agent. Null for every
 * other room, which lets a caller skip the membership read.
 */
export const soleReaderCandidateOf = (channel: SoleReaderChannel): string | null =>
  delegatedSystemDmMemberId(channel)
  ?? privateAgentHomeOwnerId(channel)
  ?? sharedAgentDmMemberId(channel)

/**
 * The person who is a channel's whole read audience, or null.
 *
 * Only a room nobody can join qualifies. A delegated system DM — the Personal
 * Assistant's, or a global agent's home — because `canModifyChannel` refuses
 * every system channel, a new member is placed in standard rooms only, and
 * bootstrap keeps exactly its owner. A private agent's home and a person's DM
 * with a shared agent because the database refuses any other membership. Even so the answer needs two proofs:
 * the room's key names the person, and its live membership is that person
 * alone (`members` needs at most two rows to tell). A room that has somehow
 * gained a second member keeps every restriction.
 */
export const soleReaderOfChannel = (channel: SoleReaderChannel & {
  members: ReadonlyArray<{ userId: string }>
}): string | null => {
  const owner = soleReaderCandidateOf(channel)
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
  projectId: string | null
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
 * Scope types for a hosted agent mailbox, which let the send gate tell
 * "answered from this correspondence" apart from "answered from something the
 * recipient cannot reach".
 *
 * A conversation is its own audience: its correspondents may read it, and a
 * second correspondent in the same mailbox may not. Reading one conversation
 * therefore stamps `email_conversation:{conversationId}`, and only the listing,
 * which names every correspondent at once, stamps the mailbox-wide
 * `email:{mailboxId}`. A single mailbox scope for both made every conversation
 * look like the one being answered.
 */
export const EMAIL_SCOPE_TYPE = 'email'
export const EMAIL_CONVERSATION_SCOPE_TYPE = 'email_conversation'

export const emailMailboxScope = (mailboxId: string): BasisScopeRow => ({
  scopeId: mailboxId,
  scopeType: EMAIL_SCOPE_TYPE,
})

export const emailConversationScope = (conversationId: string): BasisScopeRow => ({
  scopeId: conversationId,
  scopeType: EMAIL_CONVERSATION_SCOPE_TYPE,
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
   * The hosted-mail conversation whose operations thread this destination
   * *is*. Reading the conversation an agent is answering is not privileged in
   * the thread that exists to discuss it — without this, every email run would
   * be restricted relative to its own thread, which would suppress its live
   * stream and force an approval on every single reply.
   *
   * That one conversation only. Another conversation in the same mailbox, or
   * the listing, stays in the reply's basis: the next run answering this thread
   * reads the reply back as its history, and an unstamped reply would hand it
   * another correspondent's mail to send with nothing left to say where it
   * came from.
   */
  impliedEmailConversationId?: string | null,
): BasisScopeRow[] => [
  { scopeId: destination.organizationId, scopeType: 'organization' },
  ...(destination.projectId ? [{ scopeId: destination.projectId, scopeType: 'project' }] : []),
  { scopeId: destination.teamId, scopeType: 'team' },
  { scopeId: destination.channelId, scopeType: 'channel' },
  ...(destination.soleReaderUserId
    ? [
      { scopeId: destination.soleReaderUserId, scopeType: 'user' },
      ...(destination.soleReaderScopes ?? []).filter((scope) =>
        scope.scopeType === 'team' || scope.scopeType === 'project'),
    ]
    : []),
  ...boundAgentIds.map((scopeId) => ({ scopeId, scopeType: 'agent' })),
  ...(impliedEmailConversationId
    ? [emailConversationScope(impliedEmailConversationId)]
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
  impliedEmailConversationId?: string | null,
): BasisScopeRow[] =>
  subtractImpliedScopes(
    consumed,
    impliedByDestination(destination, boundAgentIds, impliedEmailConversationId),
  )
