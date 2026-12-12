import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const MESSAGE_HISTORY_TOOL_ID = 'message_history'
export const HISTORY_LOOKUP_TOOL_ID = 'history_lookup'

/**
 * Read a conversation in order.
 *
 * `message_search` can only confirm a phrase somebody already guessed: every
 * term must match, stop words are dropped, and it never lists what was said.
 * This is the other half — a page of the conversation as it happened. It
 * pages the same unrestricted rows as search. A settled-card reference reopens
 * one message through the current thread's full conversation admission.
 *
 * Spec: docs/plans/2026-09-27-history-lookup-and-cache-stable-context.md.
 */
export const MESSAGE_HISTORY_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: MESSAGE_HISTORY_TOOL_ID,
  category: 'conversation',
  summary: 'Read a conversation\'s messages in order, a page at a time.',
  label: 'Message History',
  description:
    'Read messages newest first with time, author, link and text. Defaults to this conversation. '
    + 'Use history_lookup for more than two pages.',
  parameters: {
    type: 'object',
    properties: {
      channelId: {
        type: 'string',
        description: 'Channel to read.',
      },
      threadId: {
        type: 'string',
        description: 'Exact conversation from agent_conversations_list.',
      },
      cardRef: {
        type: 'string',
        description: 'Use alone to expand this chat’s cardRef or nextCardRef.',
      },
      before: {
        type: 'string',
        description: 'Previous page’s nextBefore.',
      },
      limit: {
        type: 'integer',
        description: 'Messages per page. Default 30, at most 50.',
      },
      mine: {
        type: 'boolean',
        description: 'Only messages you posted.',
      },
    },
    required: [],
  },
  safe: true,
}

/**
 * A sub-agent that reads a conversation's history and reports back.
 *
 * Safe, unlike `delegate`, and the flag is accurate rather than hopeful: the
 * sub-agent is given `message_history` and `message_search` and nothing else,
 * so a call can only read what the run may already read. `delegate` inherits
 * the parent's whole toolset, which is why it is effectful and policy-gated.
 */
export const HISTORY_LOOKUP_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: HISTORY_LOOKUP_TOOL_ID,
  category: 'conversation',
  summary: 'Ask a sub-agent to read a conversation\'s history and report what it finds.',
  label: 'History Lookup',
  description:
    'Send a sub-agent to read a conversation\'s history and answer one question about it: what '
    + 'was said, what you already posted, whether something came up before. It reads as far '
    + 'back as it needs and returns a short digest with links, so the transcript never enters '
    + 'this conversation. The sub-agent sees only the question you write. Omit channelId to '
    + 'ask about the conversation you are in.',
  parameters: {
    type: 'object',
    properties: {
      question: {
        type: 'string',
        description: 'What to find out, written so it stands on its own.',
      },
      channelId: {
        type: 'string',
        description: 'Optional channel ID. Defaults to the conversation you are in.',
      },
    },
    required: ['question'],
  },
  safe: true,
}

export const HISTORY_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  MESSAGE_HISTORY_TOOL_DEFINITION,
  HISTORY_LOOKUP_TOOL_DEFINITION,
]
