import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const AGENT_CONVERSATION_START_TOOL_ID = 'agent_conversation_start'
export const AGENT_CONVERSATIONS_LIST_TOOL_ID = 'agent_conversations_list'
export const AGENT_CONVERSATION_MOVE_TOOL_ID = 'agent_conversation_move'

export const CONVERSATION_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: AGENT_CONVERSATION_START_TOOL_ID,
    category: 'agents',
    summary: 'Start a separate conversation with an agent and give it a job.',
    label: 'Start Agent Conversation',
    description:
      'Start a NEW, separate conversation with another agent and send it a job. The '
      + 'conversation is its own chat with its own context, so it runs on its own while '
      + 'this one carries on — use it for work that should go away and happen (a piece '
      + 'of research, a report, a long task) or for a topic that deserves its own thread '
      + 'with that agent, rather than making the person wait here. Name the agent as the '
      + 'person named it; use agent_conversations_list to find previous work first. '
      + 'Write `message` as the job itself, addressed to that agent. Optionally give a '
      + '`title` (otherwise the first line of the message names it) and a `channel` '
      + '(otherwise it goes to your own conversation with that agent, or the room you '
      + 'both work in). A live card for the new conversation appears in this chat the '
      + 'moment it starts, showing its status, what it is doing now and a way in — so '
      + 'point the person at the card instead of describing progress you cannot see.',
    parameters: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          description: 'The agent to talk to, by name or agentId.',
        },
        message: {
          type: 'string',
          description:
            'The opening message: the job, written to that agent. It is posted in the '
            + 'new conversation and is what starts its run.',
        },
        title: {
          type: 'string',
          description:
            'Optional short name for the conversation. Omit to name it after the first '
            + 'line of the message.',
        },
        channel: {
          type: 'string',
          description:
            'Optional room to hold the conversation, by name or channelId. Must be one '
            + 'you can post in that the agent works in.',
        },
      },
      required: ['agent', 'message'],
    },
    safe: false,
  },
  {
    id: AGENT_CONVERSATIONS_LIST_TOOL_ID,
    category: 'agents',
    summary: 'List the conversations you can see with one agent.',
    label: 'List Agent Conversations',
    description:
      'List permitted conversations with an agent, newest activity first, with status and ids. '
      + 'Each row says what reports into it, if anything. Ticket, document and event work threads '
      + 'are left out unless `work` names them. '
      + 'Private rows omit titles and room names; read a conversation for its contents. '
      + 'Search covers public conversations only. Use returned ids rather than guessing.',
    parameters: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          description: 'The agent whose conversations to list, by name or agentId. Omit for your own conversations.',
        },
        cursor: { type: 'string', description: 'The nextCursor returned by the previous page.' },
        query: {
          type: 'string',
          description: 'Search public conversation titles or messages. Omit to list private conversations too.',
        },
        bound: {
          type: 'string',
          enum: ['only', 'exclude'],
          description: 'only: conversations a schedule, event or other source reports into; exclude: the other chats.',
        },
        work: {
          type: 'string',
          enum: ['ticket', 'document', 'event'],
          description: 'List the agent\'s work threads of this kind instead of conversations.',
        },
        projectId: { type: 'string', description: 'With work=ticket: only this project\'s ticket threads.' },
      },
      required: [],
    },
    safe: true,
  },
  {
    id: 'agent_conversation_send',
    category: 'conversation',
    summary: 'Send an update to an existing conversation; optionally request a reply.',
    label: 'Send Conversation Update',
    description: 'Send a message to a conversation you found with agent_conversations_list. '
      + 'It is posted under your own agent name, including when the destination is another '
      + 'conversation with you. An update does not start a run. Set requestReply=true only '
      + 'when you need the recipient to act or answer. A requested reply is queued, not proof '
      + 'that the work finished. Read the destination history to see what happened. '
      + 'Use agent_specialist_delegate for saved specialists whose result must return automatically. '
      + 'Use agent_conversation_start only when a new conversation is needed. '
      + 'A ticket\'s work thread is different: use it there only when the person meant their message '
      + 'for that ticket\'s work, as an answer or an instruction. It passes on their own message from '
      + 'this turn, word for word, as their steer, and never your message text; the result says whether '
      + 'it reached the work.',
    parameters: {
      type: 'object',
      properties: {
        conversation: { type: 'string', description: 'Existing thread id from agent_conversations_list.' },
        message: { type: 'string', description: 'The update or request addressed to the receiving agent.' },
        agent: { type: 'string', description: 'Recipient name or id, only needed in a room with several agents.' },
        requestReply: { type: 'boolean', description: 'Ask the recipient to respond. Default false for updates.' },
      },
      required: ['conversation', 'message'],
    },
    safe: false,
  },
  {
    id: AGENT_CONVERSATION_MOVE_TOOL_ID,
    category: 'conversation',
    summary: 'Move where schedules and other updates report, in your direct chat with this person.',
    label: 'Move Conversation Updates',
    requiresLiveRequester: true,
    description:
      'Make the schedules, events and other updates that report into a conversation of your direct chat '
      + 'with this person report into another conversation of it instead: a new one, or one they already '
      + 'have with you. Use it only when the person has asked, in their own words and in any language, for '
      + 'updates to go somewhere else; what they want is your judgement from what they said, and a question '
      + 'about where something reports is not that request. The old conversation keeps its history; work '
      + 'already started finishes there, and the next update arrives in the new one. Never General, a ticket '
      + 'or document workspace, or another room. For a specific routine, take its UUID from the reporting '
      + 'list or look it up with list_scheduled_tasks. Never ask the person to supply internal IDs. '
      + 'To move all updates here to a separate chat, pass only '
      + '{"to":"new"}. Only confirm a move after success. On refusal, explain what stayed and why. '
      + 'A successful move posts a destination card here.',
    parameters: {
      type: 'object',
      properties: {
        conversation: {
          type: 'string', format: 'uuid',
          description: 'Omit for this chat. Otherwise use the source thread ID, never a schedule ID.',
        },
        to: {
          type: 'string',
          description: 'For a separate chat, pass "new". The tool creates it without a name or ID. '
            + 'For an existing chat, pass its thread ID.',
        },
        title: { type: 'string', minLength: 1, maxLength: 200, description: 'Optional name for a new conversation.' },
        sources: {
          type: 'array',
          minItems: 1, maxItems: 50,
          items: { type: 'string', format: 'uuid' },
          description: 'For all updates omit this field entirely. Never send an empty array. For a subset, use exact '
            + 'source UUIDs from the reporting list '
            + 'or list_scheduled_tasks. Omit `conversation`. Message references like #abc123 are invalid.',
        },
      },
      required: ['to'],
    },
    safe: false,
  },
  {
    id: 'agent_communications_list',
    category: 'conversation',
    summary: 'Find previous specialist and peer exchanges involving an agent.',
    label: 'List Agent Exchanges',
    description: 'List actual agent-to-agent requests and results the current requester may read. '
      + 'Omit agent for your own exchanges. Use this before repeating delegated work. '
      + 'Read a result with agent_communication_read; a request alone is not proof of completion. '
      + 'Follow nextCursor while it is present, even when an authorized page is empty.',
    parameters: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'Agent name or id; defaults to yourself.' },
        query: { type: 'string', description: 'Optional words from the request, result or conversation title.' },
        cursor: { type: 'string', description: 'The nextCursor returned in this run.' },
      },
    },
    safe: true,
  },
  {
    id: 'agent_communication_read',
    category: 'conversation',
    summary: 'Read the actual messages in a previous agent exchange.',
    label: 'Read Agent Exchange',
    description: 'Read an exchange returned by agent_communications_list, with each sender and message. '
      + 'Checks the current requester, selected team, both conversations and source permissions again.',
    parameters: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'Agent name or id used to find this exchange; defaults to yourself.' },
        communication: { type: 'string', description: 'The exact exchange id from agent_communications_list.' },
      },
      required: ['communication'],
    },
    safe: true,
  },
]
