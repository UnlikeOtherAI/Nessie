import type {
  AgentMention, AuthorizedActionContext, PERSON_MESSAGE_AUTHORSHIP, RunCreditBudgetIntent,
} from '@nessie/schemas'
import type { ReplyRootMetadata } from '@nessie/runtime'
import type { MessageWithReactions } from './message-read-model.js'
import type { ChannelAgent } from './message-agent-mentions.js'
import type { ChatAnsweredCard } from './agent-card-chat-answer.js'
import type { MessageEmbeddingRequest } from './message-embedding.js'

export type CreateThreadMessageResult =
  | {
      // The exact message this thread already holds for the caller's
      // idempotency key. A retried send lands here instead of creating a
      // second copy; the route replays the original response shape.
      kind: 'replayed'
      message: MessageWithReactions
      // Re-derived from the committed message's own mention metadata so a lost
      // first response can still offer its unbound-agent consent action.
      pendingAgentInvites: { id: string; name: string }[]
    }
  | {
      kind: 'created'
      message: MessageWithReactions
      linkedAttachmentCount: number
      channelAgents: ChannelAgent[]
      // Direct @mentions (excluding the author) that received a durable alert.
      alertedUserIds: string[]
      // The people the message addresses, exactly as handed to the mention
      // alerts and the push (`mentionUserIds` on `push.dispatch`). The
      // announcement carries them so the open app can judge its banner under
      // the Mentions switch. Optional so a hand-built result still type-checks;
      // absent reads as nobody.
      mentionUserIds?: string[]
      // Agents @mentioned in the message that are not members of the channel.
      // They are NOT dispatched; the client offers to invite them.
      pendingAgentInvites: { id: string; name: string }[]
      // Structured agent mentions retained from the validated message.
      agentMentions?: AgentMention[]
      // Set when the message is a reply: the root id plus its post-bookkeeping
      // metadata, so the route can publish `message.reply.meta` without a
      // re-read.
      replyRoot?: { rootMessageId: string; metadata: ReplyRootMetadata }
      // Slack-parity "Also send to #channel": the top-level copy of a reply.
      broadcastMessage?: MessageWithReactions
      // Set only when this message named its conversation (the first top-level
      // user message in an agent thread still carrying the default title), so
      // the client can show the new name without a re-read. Additive: absent on
      // every other send.
      conversationTitle?: string
      // Set only when this top-level message answered the room agent's
      // waiting card and resumed its run (`agent-card-chat-answer.ts`): the
      // run is already its answer, so nothing else may wake an agent for it.
      answeredCard?: ChatAnsweredCard
    }
  | {
      kind: 'thread_not_found'
    }
  | {
      // rootMessageId did not reference a top-level message in this thread.
      kind: 'invalid_root'
    }
  | {
      // A mention was not an agent identity the sender may address here.
      // Never treat client-provided ids as an authority.
      kind: 'invalid_agent_mention'
    }

export type CreateThreadMessageInput = {
  identityDirectory?: import('./uoa-identity-directory.js').UoaIdentityDirectory
  /** Validated by the Clients request route; never accepted as arbitrary chat metadata. */
  clientsEmailRequest?: import('@nessie/schemas').ClientsEmailRequest

  content: string
  attachmentIds?: string[]
  threadId: string
  userId: string
  rootMessageId?: string
  alsoSendToChannel?: boolean
  requiresConfirmation?: boolean
  /** Server-admitted Set goal action, stamped beside the authenticated authorship marker. */
  explicitGoalIntent?: true
  wireframeContext?: import('@nessie/schemas').WireframeAuthoringContext
  kelpieDeviceId?: string
  nativeBrowserClientId?: string
  agentMentions?: AgentMention[]
  /**
   * Set only by a route whose request is a signed-in person's composer send
   * (`POST /api/threads/:threadId/messages` and a conversation's opening
   * line). Stamped as `metadata.authorship`, the allowlist marker an
   * executor conversation lease carries on; a voice hand-off is written by
   * the voice model's tool call and leaves it unset.
   */
  authorship?: typeof PERSON_MESSAGE_AUTHORSHIP
  /** Required when the destination has agent bindings; captured from the authorizing request. */
  actorContext?: AuthorizedActionContext
  /**
   * Set only by the message route, for a person who can edit the board
   * writing in a ticket's work thread: stamped as `metadata.ticketWorkSteer`,
   * the mark a `ticket.work` run's conversation admits a person's words by,
   * with the `ticket-work.thread-message` job enqueued in the same
   * transaction (docs/standards/ticket-work.md → "The work thread").
   */
  ticketWorkSteer?: true
  clientMessageId?: string
  creditBudgetIntent?: RunCreditBudgetIntent
  embedding?: MessageEmbeddingRequest
}
