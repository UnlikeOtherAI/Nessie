import { Prisma } from '@prisma/client'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { recordOrganizationWideRead } from '../execute/disclosure-basis.js'
import { originalHumanAuthorId } from '../execute/private-conversation-lineage.js'

/**
 * Disclosure rules for the agent-facing conversation searches.
 *
 * Two separate obligations, both missing before: what a search may *return*, and
 * what returning it makes of the reply.
 */

/**
 * Exclude internal system messages and any row carrying a disclosure basis.
 *
 * `m` must be the alias of the `messages` table in the surrounding query.
 *
 * A person's search admits the basis-carrying messages whose scopes that person
 * satisfies (`personMessageBasisAdmission`, `api/src/services`), because a
 * person reading a snippet keeps it on their own screen. A run excludes every
 * basis-carrying row outright, with or without a live requester: an agent can
 * carry a snippet into another room in its next sentence, and a search has
 * nowhere to render a withheld placeholder.
 */
export const UNRESTRICTED_MESSAGES_ONLY = Prisma.sql`m."role" <> 'system' AND NOT EXISTS (
  SELECT 1 FROM "message_basis_scopes" mbs WHERE mbs."message_id" = m."id"
)`

/**
 * The Prisma-query spelling of the same rule, for the searches that hydrate
 * rows through `message.findMany` rather than raw SQL.
 */
export const unrestrictedMessagesOnly = { role: { not: 'system' }, basisScopes: { none: {} } } as const

/**
 * Record the channels a search actually read from as run provenance.
 *
 * A snippet is content: an agent that searches a channel most of the room cannot
 * see, and answers from what it found, is disclosing that channel's material.
 *
 * **A public channel is never recorded as a channel.** A viewer's channel
 * scopes are built from their `ChannelMember` rows alone
 * (`packages/runtime/src/disclosure-access.ts`), so a public channel someone can
 * read but has not joined contributes no scope to them. Stamping it would
 * withhold the reply from people entitled to read the source — over-restriction,
 * and untrue besides: material anyone in the organisation may read is not
 * privileged anywhere inside it. Outside it, it is: the read is recorded as
 * organisation-wide (`recordOrganizationWideRead`), which only an external
 * send gate reads. `protected` and `private` both count.
 */
export const recordMessageChannelRead = (
  context: Pick<BuiltinToolRuntimeContext, 'channel' | 'consumedSources'>,
  channels: readonly { id: string; systemChannelType?: string | null; type?: string; visibility: string }[],
): void => {
  const sink = context.consumedSources
  if (!sink || channels.length === 0) {
    return
  }

  for (const channel of channels) {
    const isPrivateByKind = channel.type === 'dm' || Boolean(channel.systemChannelType)
    if (!isPrivateByKind && channel.visibility === 'public') {
      recordOrganizationWideRead(sink, context.channel, channel.id)
      continue
    }
    sink.add({ scopeId: channel.id, scopeType: 'channel' })
  }
}

/**
 * A returned private message retains its private-conversation lineage.
 *
 * A non-human/legacy row can contain private conversation material but cannot
 * establish a human author. Mark that uncertainty explicitly: a known author
 * from another result in the same channel must never re-attribute it.
 */
export const recordPrivateConversationMessageRead = (
  context: Pick<BuiltinToolRuntimeContext, 'consumedSources'>,
  messages: readonly ({
    agentId: string | null
    channelId: string
    channelVisibility: string
    disclosureSources: readonly { sourceAuthorUserId: string | null; sourceChannelId: string }[]
    metadata: unknown
    onBehalfOfUserId: string | null
    role: string
    userId: string | null
  })[],
): void => {
  const sink = context.consumedSources
  if (!sink) return
  for (const message of messages) {
    if (message.channelVisibility === 'public') continue
    if (message.disclosureSources.length > 0) {
      for (const source of message.disclosureSources) {
        sink.addPrivateConversationSource(source)
      }
      continue
    }
    sink.addPrivateConversationSource({
      sourceAuthorUserId: originalHumanAuthorId(message),
      sourceChannelId: message.channelId,
    })
  }
}

/**
 * The same rule for a channel *directory* read: `channel_list`, `channel_find`,
 * the channel labels `agent_list` and `agent_bind_channel` name, and the
 * record `channel_update` echoes.
 *
 * Not only message bodies are scoped material: a private channel's existence,
 * label and topic are visible to its members alone, and a delegated run
 * resolves them through the acting person's own `ChannelMember` rows
 * (`buildVisibleChannelWhere`). An agent that lists them and then names one in a
 * reply is disclosing them, so the read owes the sink its scopes — the
 * AGENTS.md rule that the obligation sits on the read, not on the reply.
 *
 * One exemption, and only one: a direct message named by its label alone. A
 * directory read reaches a DM only through the person's own membership of it,
 * and stamping every DM a list returned put each of their conversations with
 * their assistants into the run's basis — the project write gate then refused
 * every ticket write for the rest of the run, although no word of those rooms
 * had been read. A DM row that prints free text its members wrote (a topic)
 * still stamps, and a private or protected team channel stamps as it always
 * did. The trade-off is in `docs/standards/disclosure-boundaries.md`.
 */
export const recordChannelDirectoryRead = (
  context: Pick<BuiltinToolRuntimeContext, 'channel' | 'consumedSources'>,
  channels: readonly { id: string; topic?: string | null; type: string; visibility: string }[],
): void => recordMessageChannelRead(
  context,
  channels.filter((channel) => channel.type !== 'dm' || Boolean(channel.topic)),
)

/**
 * Provenance for an agent-directory read (`agent_list`).
 *
 * A PRIVATE agent is unambiguously privileged material, and `agent:<id>` names
 * exactly its live owner — the person a delegated run is acting as — so the
 * stamp restricts the reply to them and never silences the run against its own
 * audience.
 *
 * Team-visible rows are deliberately NOT stamped. `agent:<id>` means
 * "everybody who passes the shared live agent-visibility predicate", while
 * `listAgentsForUser` hands an organisation OWNER a strictly wider list
 * (unbound agents, and agents bound only into private channels they are not in).
 * Stamping those would compute a basis the requesting owner does not satisfy
 * and withhold the answer from the only reader of their own DM. What *is*
 * expressible about them — the non-public channels their bindings named — is
 * stamped by `recordChannelDirectoryRead` on the same read.
 */
export const recordVisibleAgentRead = (
  context: Pick<BuiltinToolRuntimeContext, 'consumedSources'>,
  agents: readonly { id: string; visibility: string }[],
): void => {
  const sink = context.consumedSources
  if (!sink) return

  for (const agent of agents) {
    if (agent.visibility !== 'private') continue
    sink.add({ scopeId: agent.id, scopeType: 'agent' })
  }
}
