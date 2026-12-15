import { subtractImpliedScopes } from '@nessie/runtime'
import type { BasisScope, ConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
export * from '@nessie/runtime/consumed-source-sink'

/**
 * Record organisation-wide material a run read: a public room's messages,
 * names or files, a recalled passage from one, or a connector installed for
 * the whole organisation or on one of its public rooms.
 *
 * It used to record nothing, because nothing inside the organisation is
 * restricted by it — which left the external send gates blind, and an
 * `auto_reply` mailbox could mail a public room's history out unasked. It is
 * not a channel scope: viewer channel scopes come from `ChannelMember` rows
 * alone, so that would withhold replies from everyone who reads the room
 * without having joined it. Nor is it in `list()` (`addOrganizationWideRead`).
 *
 * The room the run answers in is exempt. Its transcript is every run's own
 * context, its replies and the external send gates both imply it, and a hosted
 * mailbox answers in its own public room — recording it would park every reply.
 */
export const recordOrganizationWideRead = (
  sink: ConsumedSourceSink | undefined,
  room: { id: string; organizationId: string },
  sourceChannelId: string | null = null,
): void => {
  if (sink && sourceChannelId !== room.id) sink.addOrganizationWideRead(room.organizationId)
}

/**
 * The pure reply-basis computation lives in `@nessie/runtime` so the API (the
 * DeepWater research-run viewer predicate) and the worker derive "what this
 * destination already implies" from one implementation.
 */
export {
  computeReplyBasis,
  emailConversationScope,
  emailMailboxScope,
  subtractImpliedScopes,
} from '@nessie/runtime'

/**
 * What a run consumed that a recipient outside Nessie has no claim to: the
 * sources an outgoing email names on its approval, and the ones that stop a
 * hosted mailbox from sending on its own.
 *
 * Deliberately not `computeReplyBasis`. A room's organisation, project and
 * team imply the room's readers, but an email recipient is in none of them, so
 * team or organisation material that is unrestricted in the room is wholly
 * unauthorised for them. Three things are implied and nothing else: the
 * correspondence being answered, the room the run answers in (its memories of
 * earlier conversations carry that room's scope) and the agent itself, whose
 * own documents enter every run it makes. Without any one of the three every
 * send would stop. `correspondence` is null when the send answers none — a new
 * hosted-mail conversation goes to people party to nothing the run read.
 *
 * It reads the sink itself, organisation-wide reads included: another public
 * room or an organisation connector restricts nothing in the room, so it is
 * kept out of the basis (`addOrganizationWideRead`), but the recipient is
 * outside the organisation too.
 */
export const sourcesBeyondOutsideRecipient = (
  sink: Pick<ConsumedSourceSink, 'list' | 'organizationWideReads'>,
  own: { agentId: string; channelId: string; correspondence: BasisScope | null },
): BasisScope[] =>
  subtractImpliedScopes([...sink.list(), ...sink.organizationWideReads()], [
    ...(own.correspondence ? [own.correspondence] : []),
    { scopeId: own.channelId, scopeType: 'channel' },
    { scopeId: own.agentId, scopeType: 'agent' },
  ])
