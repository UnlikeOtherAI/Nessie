import { AGENT_ADMIN_TOOL_DEFINITIONS } from './builtin-agent-tools.js'
import { SYSTEM_TOOL_FEEDBACK_TOOL } from './builtin-system-tool-feedback.js'
import { AGENT_DESIGN_TOOL_DEFINITIONS } from './builtin-agent-design-tools.js'
import { SPECIALIST_TOOL_DEFINITIONS } from './builtin-specialist-tools.js'
import { GOAL_TOOL_DEFINITIONS } from './builtin-goal-tools.js'
import { OUTCOME_JOB_TOOL_DEFINITIONS } from './builtin-outcome-job-tools.js'
import { HISTORY_TOOL_DEFINITIONS } from './builtin-history-tools.js'
import { CAPABILITY_USE_TOOL_DEFINITION, DELEGATE_TOOL_DEFINITION, WORKER_REPORT_TOOL,
  SPAWN_SUBTASK_TOOL } from './builtin-worker-tools.js'
export { CAPABILITY_USE_TOOL_DEFINITION } from './builtin-worker-tools.js'
import {
  CONVERSATION_REFERENCE_TOOL_DEFINITION,
  NAVIGATION_TOOL_DEFINITIONS,
} from './builtin-navigation-tools.js'
import { APP_SETUP_TOOL_DEFINITIONS } from './builtin-app-setup-tools.js'
import {
  DASHBOARD_EMBED_TOOL_DEFINITIONS,
  DASHBOARD_TOOL_DEFINITIONS,
} from './builtin-dashboard-tools.js'
import {
  ATTACHMENT_LIST_TOOL_DEFINITION,
  ATTACHMENT_READ_TOOL_DEFINITION,
  ATTACHMENT_UPLOAD_TOOL_DEFINITION,
} from './builtin-attachment-tools.js'
import { CARD_TOOL_DEFINITIONS } from './builtin-card-tools.js'
import { EVENT_RESULT_SUBMIT_TOOL_DEFINITION } from './builtin-internal-event-tools.js'
import { CLIENTS_SERVICE_RESULT_TOOL_DEFINITION } from './builtin-clients-service-tools.js'
import { HANDOFF_TOOL_DEFINITIONS } from './builtin-handoff-tools.js'
import { CHANNEL_TOOL_DEFINITIONS } from './builtin-channel-tools.js'
import { TEAM_STRUCTURE_TOOL_DEFINITIONS } from './builtin-team-structure-tools.js'
import { TICKET_BOARD_CREATE_TOOL_DEFINITION, TICKET_TOOL_DEFINITIONS } from './builtin-ticket-tools.js'
import { AGENT_PEER_DELEGATE_TOOL_DEFINITION } from './builtin-peer-delegation-tools.js'
import { BROWSER_TOOL_DEFINITIONS } from './builtin-browser-tools.js'
import { KELPIE_TOOL_DEFINITIONS } from './builtin-kelpie-tools.js'
import { COMMS_TOOL_DEFINITIONS } from './builtin-comms-tools.js'
import { CLIENTS_TOOL_DEFINITIONS } from './builtin-clients-tools.js'
import { CLIENTS_MANAGEMENT_TOOL_DEFINITIONS } from './builtin-clients-management-tools.js'
import { SOCIAL_TOOL_DEFINITIONS } from './builtin-social-tools.js'
import { NEWSLETTER_TOOL_DEFINITIONS } from './builtin-newsletter-tools.js'
import { CLIENTS_SERVICE_TOOL_DEFINITIONS, EMAIL_ACCOUNT_TOOL_DEFINITIONS } from './builtin-email-account-tools.js'
import { EMAIL_TRIGGER_REPLY_TOOL_DEFINITIONS } from './builtin-email-trigger-tools.js'
import { EMAIL_TRIGGER_SETUP_TOOL_DEFINITIONS } from './builtin-email-trigger-setup-tools.js'
import { MEMBER_GUIDANCE_TOOL_DEFINITIONS } from './builtin-member-guidance-tools.js'
import { EMAIL_TOOL_DEFINITIONS } from './builtin-email-tools.js'
import { GOOGLE_TOOL_DEFINITIONS } from './builtin-google-tools.js'
import { GOOGLE_FILE_TOOL_DEFINITIONS } from './builtin-google-file-tools.js'
import { SLACK_TOOL_DEFINITIONS } from './builtin-slack-tools.js'
import { MICROSOFT_TOOL_DEFINITIONS } from './builtin-microsoft-tools.js'
import { MAILBOX_TOOL_DEFINITIONS } from './builtin-mailbox-tools.js'
import { CHANNELS_INBOX_TOOL_DEFINITIONS, MAIL_BRIDGE_TOOL_DEFINITIONS } from './builtin-mail-bridge-tools.js'
import { MAIL_PRESENT_TOOL_DEFINITION } from './builtin-mail-presentation-tools.js'
import { CONNECTOR_TOOL_DEFINITIONS } from './builtin-connector-tools.js'
import { EXECUTOR_TOOL_DEFINITIONS } from './builtin-executor-tools.js'
import { RETAINED_IMPORT_TOOL_DEFINITIONS } from './builtin-retained-import-tools.js'
import { CODING_SESSION_GRANT_DEFINITIONS } from './coding-session-grant-definitions.js'
import { INTEGRATION_TOOL_DEFINITIONS } from './builtin-integration-tools.js'
import { KB_COMMENT_TOOL_DEFINITIONS } from './builtin-kb-comment-tools.js'
import { KB_TOOL_DEFINITIONS } from './builtin-kb-tools.js'
import { PLATFORM_SKILL_TOOL_DEFINITIONS } from './builtin-skill-tools.js'
import { MEMORY_TOOL_DEFINITIONS } from './builtin-memory-tools.js'
import { SHEET_TOOL_DEFINITIONS } from './builtin-sheet-tools.js'
import { TABLE_TOOL_DEFINITIONS } from './builtin-table-tools.js'
export { TABLE_TOOL_DEFINITIONS } from './builtin-table-tools.js'
/** The query document's grammar, as `table_query` offers it; a person's question is drafted against it too. */
export { queryParameter as TABLE_QUERY_DOCUMENT_SCHEMA } from './builtin-table-tool-parameters.js'
import { TASK_SET_TOOL_DEFINITIONS } from './builtin-task-set-tools.js'
import { TODO_TOOL_DEFINITIONS } from './builtin-todo-tools.js'
import { TRAVEL_TOOL_DEFINITIONS } from './builtin-travel-tools.js'
import { WEB_FETCH_TOOL_DEFINITION, WEB_PICTURE_SAVE_TOOL_DEFINITION, WEB_SEARCH_TOOL_DEFINITION } from './builtin-web-tools.js'

export { KB_DOCUMENT_COMPOSE_TOOL_ID, KB_DOCUMENT_EDIT_TOOL_ID } from './builtin-kb-tools.js'
export { ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS } from './builtin-schedule-tools.js'
export { WATCH_FOR_TOOL_ID } from './builtin-watch-tools.js'
import { SCHEDULE_TOOL_DEFINITIONS } from './builtin-schedule-tools.js'
import { WATCH_TOOL_DEFINITIONS } from './builtin-watch-tools.js'
import { LIVE_PROGRESS_TOOL_DEFINITIONS } from './builtin-live-progress-tools.js'
import { PROJECT_DRIVE_TOOL_DEFINITIONS } from './builtin-project-drive-tools.js'
import { CODE_REVIEW_TOOL_DEFINITIONS } from './builtin-code-review-tools.js'
import {
  FILE_GLOB_TOOL_DEFINITION,
  FILE_READ_TOOL_DEFINITION,
  FILE_WRITE_TOOL_DEFINITION,
  HTTP_FETCH_TOOL_DEFINITION,
} from './builtin-tools-sandboxed.js'
import { CAPABILITY_GRANT_DEFINITIONS, PROJECT_OPERATOR_TOOL_DEFINITIONS } from './builtin-project-operator-tools.js'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'
import { buildWorkflowToolDefinitions } from './workflow-tools.js'
import { WORKFLOW_AUTHORING_TOOL_DEFINITIONS } from './builtin-workflow-authoring-tools.js'

export { CARD_POST_TOOL_ID, CARD_POST_TOOL_DEFINITION } from './builtin-card-tools.js'
export {
  AGENT_HANDOFF_TOOL_DEFINITION,
  AGENT_HANDOFF_TOOL_ID,
} from './builtin-handoff-tools.js'
export {
  AGENT_CONVERSATIONS_LIST_TOOL_ID,
  AGENT_CONVERSATION_MOVE_TOOL_ID,
  AGENT_CONVERSATION_START_TOOL_ID,
} from './builtin-agent-tools.js'
export type { BuiltinToolDefinition } from './builtin-tools-types.js'
export * from './builtin-kelpie-tools.js'
export {
  APP_CONNECT_REQUEST_TOOL_DEFINITION,
  APP_CONNECT_REQUEST_TOOL_ID,
  APP_SEARCH_TOOL_DEFINITION,
  APP_SEARCH_TOOL_ID,
} from './builtin-app-setup-tools.js'
export { TODO_TOOL_DEFINITIONS } from './builtin-todo-tools.js'
export { CODE_REVIEW_TOOL_DEFINITIONS } from './builtin-code-review-tools.js'
export { LIVE_PROGRESS_START_TOOL_ID, LIVE_PROGRESS_TOOL_DEFINITIONS } from './builtin-live-progress-tools.js'
export {
  PROJECT_DRIVE_GET_TOOL_ID,
  PROJECT_DRIVE_SET_TOOL_ID,
  PROJECT_DRIVE_TOOL_DEFINITIONS,
} from './builtin-project-drive-tools.js'
export {
  FILE_GLOB_TOOL_DEFINITION,
  FILE_READ_TOOL_DEFINITION,
  FILE_WRITE_TOOL_DEFINITION,
  HTTP_FETCH_TOOL_DEFINITION,
  SANDBOXED_BUILTIN_TOOL_DEFINITIONS,
} from './builtin-tools-sandboxed.js'

export { CONVERSATION_REFERENCE_TOOL_ID } from './builtin-navigation-tools.js'
export { HISTORY_LOOKUP_TOOL_ID, MESSAGE_HISTORY_TOOL_ID } from './builtin-history-tools.js'
export {
  MEMORY_SAVE_KINDS, MEMORY_SAVE_TOOL_ID, MEMORY_SEARCH_TOOL_ID, MEMORY_READ_TOOL_ID, savesTicketComment,
  TICKET_RULE_HINT, type MemorySaveKind,
} from './builtin-memory-tools.js'

export const BUILTIN_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  ...PLATFORM_SKILL_TOOL_DEFINITIONS,
  SYSTEM_TOOL_FEEDBACK_TOOL,
  ...NAVIGATION_TOOL_DEFINITIONS,
  {
    id: 'team_search',
    category: 'team',
    summary: 'Search accessible team conversations, threads, and messages.',
    label: 'Team Search',
    description:
      'Search past conversations (channels, threads, and messages) you have access to. Returns compact results with IDs, snippets, and a `link=` path — quote that link directly rather than describing the location in prose.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'The team search query',
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of results to return',
        },
      },
      required: ['query'],
    },
    safe: true,
  },
  {
    id: 'authored_message_search',
    category: 'conversation',
    summary: 'Search accessible messages written by the current user.',
    label: 'Authored Message Search',
    personalAssistantOnly: true,
    description:
      'Search messages authored by the current user across visible team channels and threads. Each result carries a `link=` path — quote that link directly rather than describing the location in prose.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'The text to search for in authored messages',
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of results to return',
        },
      },
      required: ['query'],
    },
    safe: true,
  },
  {
    id: 'people_search',
    category: 'team',
    summary: 'Find team colleagues by display name or email address.',
    label: 'People Search',
    description:
      'Search people in the selected team by display name or email address.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'The name or email search query',
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of results to return',
        },
      },
      required: ['query'],
    },
    safe: true,
  },
  {
    id: 'send_message',
    category: 'conversation',
    summary: 'Send a message as the current user.',
    label: 'Send Message',
    description:
      'Send a message as the current requesting user to a thread, channelId, or a DM by targetUserId. ' +
      'Optional attachmentIds must name the current user\'s still-unlinked uploads. ' +
      'Resolve named channels with channel_find first; do not guess between duplicate channel names.',
    parameters: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'Message content to send',
        },
        attachmentIds: {
          type: 'array',
          description:
            'Up to 10 IDs returned by attachment_upload. Each is linked to this message.',
          items: { type: 'string' },
          maxItems: 10,
          minItems: 1,
          uniqueItems: true,
        },
        threadId: {
          type: 'string',
          description: 'Destination thread ID',
        },
        channelId: {
          type: 'string',
          description: 'Destination channel ID',
        },
        targetUserId: {
          type: 'string',
          description: 'User ID to DM',
        },
      },
      required: ['content'],
    },
    // A team-shared agent may send only after its owner has deliberately
    // enabled this capability in that agent's tool policy.
    requiresExplicitGrant: true,
    safe: false,
  },
  {
    id: 'update_preferences',
    category: 'team',
    summary: "Replace the current user's team preferences.",
    label: 'Update Preferences',
    personalAssistantOnly: true,
    description:
      'Update the current user preferences object, such as starred channels or people.',
    parameters: {
      type: 'object',
      properties: {
        preferences: {
          type: 'object',
          description: 'The replacement user preferences object',
        },
      },
      required: ['preferences'],
    },
    safe: false,
  },
  {
    id: 'workflow_transform_preview',
    category: 'workflows',
    summary: 'Test a workflow JMESPath transform against sample JSON.',
    label: 'Workflow Transform Preview',
    description:
      'Evaluate a workflow JMESPath expression against a sample JSON document and return the result. ' +
      'Use it to author and check a `transform` step mapping (or an inline `jmespath:` value) before saving ' +
      'the graph — the same compiler and security envelope the designer and the worker use.',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: 'The JMESPath expression to evaluate',
        },
        sampleJson: {
          description: 'The sample document to evaluate against (JSON value or JSON string)',
        },
      },
      required: ['expression', 'sampleJson'],
    },
    safe: true,
  },
  {
    id: 'document_read',
    category: 'knowledge',
    summary: 'Read a project-local markdown document by path or topic.',
    label: 'Document Read',
    description: 'Read a project-local document by path or topic. Returns markdown content.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Document path or topic to search for',
        },
      },
      required: ['query'],
    },
    safe: true,
  },
  SPAWN_SUBTASK_TOOL,
  DELEGATE_TOOL_DEFINITION,
  CAPABILITY_USE_TOOL_DEFINITION,
  AGENT_PEER_DELEGATE_TOOL_DEFINITION,
  WEB_SEARCH_TOOL_DEFINITION,
  WEB_FETCH_TOOL_DEFINITION,
  WEB_PICTURE_SAVE_TOOL_DEFINITION,
  ...TRAVEL_TOOL_DEFINITIONS,
  HTTP_FETCH_TOOL_DEFINITION,
  FILE_READ_TOOL_DEFINITION,
  FILE_WRITE_TOOL_DEFINITION,
  FILE_GLOB_TOOL_DEFINITION,
  ...SCHEDULE_TOOL_DEFINITIONS,
  ...WATCH_TOOL_DEFINITIONS,
  ...WORKFLOW_AUTHORING_TOOL_DEFINITIONS,
  // sp-messaging slice: full-text search + agent-authored message lifecycle
  {
    id: 'message_search',
    category: 'conversation',
    summary: 'Search accessible channel messages, optionally within one channel.',
    label: 'Message Search',
    description:
      'Full-text search across messages in channels visible to you. Returns ' +
      'compact results with message IDs, snippets, channel, author, and a ' +
      '`link=` path — quote that link directly rather than describing the ' +
      'location in prose.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'The full-text search query',
        },
        channelId: {
          type: 'string',
          description: 'Optional channel ID to scope the search to',
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of results to return',
        },
      },
      required: ['query'],
    },
    safe: true,
  },
  ...HISTORY_TOOL_DEFINITIONS,
  WORKER_REPORT_TOOL,
  {
    id: 'message_edit',
    category: 'conversation',
    summary: 'Edit a message previously authored by this agent.',
    label: 'Message Edit',
    description:
      'Edit a message you (this agent) previously authored. Replaces the ' +
      'content and marks the message as edited.',
    parameters: {
      type: 'object',
      properties: {
        messageId: {
          type: 'string',
          description: 'ID of the message to edit',
        },
        content: {
          type: 'string',
          description: 'New message content',
        },
      },
      required: ['messageId', 'content'],
    },
    safe: false,
  },
  {
    id: 'react',
    category: 'conversation',
    summary: "Add or remove this agent's emoji reaction to a message.",
    label: 'React To Message',
    description:
      'Add or remove an emoji reaction on a message — the same buttons a person '
      + 'clicks. Use it to acknowledge something that needs registering but no '
      + 'reply (👍 to confirm, 🎉 for good news, 👀 when you have seen it and will '
      + 'act later): a reaction says it without adding a message to read. Typing '
      + 'an emoji into a reply is not the same thing — that is still a message. '
      + 'Set remove: true to take one of your own reactions back off.',
    parameters: {
      type: 'object',
      properties: {
        messageId: {
          type: 'string',
          description: 'The message to react to.',
        },
        emoji: {
          type: 'string',
          description: 'A single emoji, e.g. 👍',
        },
        remove: {
          type: 'boolean',
          description: 'Remove this reaction instead of adding it.',
        },
      },
      required: ['messageId', 'emoji'],
    },
    safe: false,
  },
  {
    id: 'message_delete',
    category: 'conversation',
    summary: 'Soft-delete a message previously authored by this agent.',
    label: 'Message Delete',
    description:
      'Soft-delete a message you (this agent) previously authored. The message ' +
      'becomes a tombstone and its content is removed.',
    parameters: {
      type: 'object',
      properties: {
        messageId: {
          type: 'string',
          description: 'ID of the message to delete',
        },
      },
      required: ['messageId'],
    },
    safe: false,
  },
  ATTACHMENT_UPLOAD_TOOL_DEFINITION,
  ATTACHMENT_LIST_TOOL_DEFINITION,
  ATTACHMENT_READ_TOOL_DEFINITION,
  EVENT_RESULT_SUBMIT_TOOL_DEFINITION,
  CLIENTS_SERVICE_RESULT_TOOL_DEFINITION,
  ...CARD_TOOL_DEFINITIONS,
  CONVERSATION_REFERENCE_TOOL_DEFINITION,
  ...HANDOFF_TOOL_DEFINITIONS,
  ...CHANNEL_TOOL_DEFINITIONS,
  ...TEAM_STRUCTURE_TOOL_DEFINITIONS,
  ...TICKET_TOOL_DEFINITIONS,
  TICKET_BOARD_CREATE_TOOL_DEFINITION,
  ...PROJECT_OPERATOR_TOOL_DEFINITIONS,
  ...AGENT_ADMIN_TOOL_DEFINITIONS,
  ...AGENT_DESIGN_TOOL_DEFINITIONS,
  ...SPECIALIST_TOOL_DEFINITIONS,
  ...OUTCOME_JOB_TOOL_DEFINITIONS,
  ...GOAL_TOOL_DEFINITIONS,
  ...DASHBOARD_TOOL_DEFINITIONS,
  ...DASHBOARD_EMBED_TOOL_DEFINITIONS,
  ...KB_COMMENT_TOOL_DEFINITIONS,
  ...KB_TOOL_DEFINITIONS,
  ...MEMORY_TOOL_DEFINITIONS,
  ...SHEET_TOOL_DEFINITIONS,
  ...TABLE_TOOL_DEFINITIONS,
  ...CONNECTOR_TOOL_DEFINITIONS,
  ...EXECUTOR_TOOL_DEFINITIONS,
  ...RETAINED_IMPORT_TOOL_DEFINITIONS,
  ...BROWSER_TOOL_DEFINITIONS,
  ...KELPIE_TOOL_DEFINITIONS,
  ...INTEGRATION_TOOL_DEFINITIONS,
  ...COMMS_TOOL_DEFINITIONS,
  ...EMAIL_ACCOUNT_TOOL_DEFINITIONS,
  ...CLIENTS_SERVICE_TOOL_DEFINITIONS,
  ...EMAIL_TRIGGER_REPLY_TOOL_DEFINITIONS,
  ...EMAIL_TRIGGER_SETUP_TOOL_DEFINITIONS,
  ...MEMBER_GUIDANCE_TOOL_DEFINITIONS,
  ...EMAIL_TOOL_DEFINITIONS,
  ...GOOGLE_TOOL_DEFINITIONS,
  ...GOOGLE_FILE_TOOL_DEFINITIONS,
  ...SLACK_TOOL_DEFINITIONS,
  ...MICROSOFT_TOOL_DEFINITIONS,
  ...MAILBOX_TOOL_DEFINITIONS,
  ...MAIL_BRIDGE_TOOL_DEFINITIONS,
  ...CHANNELS_INBOX_TOOL_DEFINITIONS,
  ...CLIENTS_TOOL_DEFINITIONS,
  ...CLIENTS_MANAGEMENT_TOOL_DEFINITIONS,
  ...SOCIAL_TOOL_DEFINITIONS,
  ...NEWSLETTER_TOOL_DEFINITIONS,
  MAIL_PRESENT_TOOL_DEFINITION,
  ...APP_SETUP_TOOL_DEFINITIONS,
  ...TODO_TOOL_DEFINITIONS,
  ...LIVE_PROGRESS_TOOL_DEFINITIONS,
  ...PROJECT_DRIVE_TOOL_DEFINITIONS,
  ...CODE_REVIEW_TOOL_DEFINITIONS,
  ...TASK_SET_TOOL_DEFINITIONS,
]

// `delegate` is deliberately absent: the workflow builtin-tool executor has no
// case for it, so save-time validation must not accept a tool that can only
// fail at runtime (workflows-first-class plan, W5).
export const WORKFLOW_TOOL_DEFINITIONS: BuiltinToolDefinition[] = buildWorkflowToolDefinitions(
  WEB_SEARCH_TOOL_DEFINITION,
  WEB_FETCH_TOOL_DEFINITION,
)

export const BUILTIN_TOOL_IDS = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))

export const WORKFLOW_TOOL_IDS = new Set(
  WORKFLOW_TOOL_DEFINITIONS.map((tool) => tool.id),
)

// Every registry entry the deployment owns: the callable builtins, the
// workflow-only step tools, and the capability grants (`project_operator`),
// which are registered and protected like an explicit-grant builtin but are
// never a function a model is offered.
export const SYSTEM_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  ...BUILTIN_TOOL_DEFINITIONS,
  ...WORKFLOW_TOOL_DEFINITIONS.filter((tool) => !BUILTIN_TOOL_IDS.has(tool.id)),
  ...CAPABILITY_GRANT_DEFINITIONS,
  ...CODING_SESSION_GRANT_DEFINITIONS,
]

/** The verbs the `project_operator` grant opens (`BuiltinToolDefinition.projectOperator`). */
export const PROJECT_OPERATOR_TOOL_IDS: ReadonlySet<string> = new Set(
  BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.projectOperator === true).map((tool) => tool.id),
)

export const SYSTEM_TOOL_IDS = new Set(
  SYSTEM_TOOL_DEFINITIONS.map((tool) => tool.id),
)
