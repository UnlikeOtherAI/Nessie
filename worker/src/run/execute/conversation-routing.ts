/**
 * Conversation routing — the handoff-routing precedent, one door over.
 *
 * An agent that can open a separate conversation with another agent has to be
 * told the shape of the thing, or it does what it did before the tool existed:
 * relay the job itself, then narrate a status it cannot see. Five lines,
 * derived from STRUCTURAL facts only — which of the three tools actually
 * survived toolset assembly for this run — and never from message content.
 * *Whether* a given ask deserves its own conversation stays the model's
 * judgement, made from the conversation in the person's own language.
 */

export type ConversationRoutingFacts = {
  /** True when `agent_conversation_start` survived toolset assembly. */
  hasStartTool: boolean
  /** True when `agent_conversations_list` survived toolset assembly. */
  hasListTool: boolean
  hasSendTool?: boolean
  hasCommunicationsTool?: boolean
  /** True when `conversation_reference` survived toolset assembly. */
  hasReferenceTool: boolean
}

export const buildConversationRoutingBlock = (
  facts: ConversationRoutingFacts,
): string | null => {
  return [
    facts.hasStartTool ? 'agent_conversation_start opens a fresh chat for independent work. '
      + 'Its live card opens the work. Never invent status.' : '',
    facts.hasListTool ? 'agent_conversations_list finds prior work (omit agent for yours). '
      + 'Read message_history by returned threadId before repeating work or claiming completion.' : '',
    facts.hasSendTool ? 'agent_conversation_send updates an existing chat, including your own. Only requestReply wakes it. '
      + 'Check its messages for results.' : '',
    facts.hasCommunicationsTool ? 'agent_communications_list/agent_communication_read show requester-visible exchanges. '
      + 'Seeing an agent grants no access to its private conversations.' : '',
    facts.hasReferenceTool && facts.hasListTool ? 'conversation_reference posts the existing live card here.' : '',
  ].filter(Boolean).join('\n') || null
}
