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
      // waiting card and reserved its continuation (`agent-card-chat-answer.ts`): the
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
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission
  identityDirectory?: import('./uoa-identity-directory.js').UoaIdentityDirectory
  /** Validated by the Clients request route; never accepted as arbitrary chat metadata. */
  clientsEmailRequest?: import('@nessie/schemas').ClientsEmailRequest
  /** Server-validated email thread doorway metadata emitted when sharing a conversation into a channel. */
  mailSurfaceDoorway?: import('@nessie/schemas').MailSurfaceDoorwayMetadata

  admitTicketReference?: () => Promise<{
    intent: import('@nessie/schemas').TicketReferenceIntent
    target: AgentMention
  }>
  admitInvestigation?: () => Promise<import('@nessie/schemas').InvestigationRecord>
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
  nativeBrowserInstallationId?: string
  directTextRecipientId?: string
  channelMentionUserIds?: string[]
  agentMentions?: AgentMention[]
  /**
   * Set only by a route whose request is a signed-in person's composer send
   * (`POST /api/v1/messaging/threads/:threadId/messages` and a conversation's opening
   * line). Stamped as `metadata.authorship`, the allowlist marker an
   * executor conversation lease carries on; a voice hand-off is written by
   * the voice model's tool call and leaves it unset.
   */
  authorship?: typeof PERSON_MESSAGE_AUTHORSHIP
  /**
   * Set only by the MCP send tool: a program connected over MCP posted this
   * for the person. Stamped as `metadata.postedBy` beside the authorship, so a
   * ticket steer or a conversation move never takes it for the person's own
   * typing (`isProgramPostedMessageMetadata`).
   */
  postedByProgram?: true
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
