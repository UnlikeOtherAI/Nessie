import type { BuiltinToolDefinition } from './builtin-tools-types.js'
import { AGENT_AVATAR_TOOL_DEFINITIONS } from './builtin-agent-avatar-tools.js'

/**
 * Agent administration the personal assistant can do because its owner can do
 * it by clicking: see the agents, create an agent, put it in a channel, give it
 * a trigger.
 *
 * Each mirrors one REST route's authorization. `agent_list` and `agent_create`
 * are open to any member (their routes carry only authentication);
 * `agent_bind_channel` and `agent_trigger_create` require organisation owner or admin access and say so
 * when a member asks, rather than pretending the capability does not exist.
 *
 * `agent_list` is what makes the other two usable on an agent the user merely
 * named: in the UI an owner picks the agent from a list, and without this the
 * assistant could only act on an agent it had just created itself.
 *
 * **Two sets, split by `identityDelegatedOnly`.** The Personal Assistant keeps
 * the operational verbs on agents that already exist — `agent_list`,
 * `agent_bind_channel`, `agent_trigger_create`. Designing an agent — creating
 * one, reading its configuration in order to change it, knowing this
 * team's tool catalogue, rewriting it, restyling it — belongs to the Agent
 * Designer, which reaches these through its blueprint's `identityToolIds`; the
 * PA hands the conversation over with `agent_handoff` instead. That is the
 * whole isolation story: the design catalogue is large and belongs in one
 * agent's context, and a person who asked their assistant for an agent lands in
 * a conversation with the specialist rather than getting a thinner version of
 * it. `agent_update` gates on the agent's ownership state through the one
 * shared `canEditAgent` predicate the PUT route uses, so a conversation and a
 * form cannot disagree about who may rewrite an agent.
 */
export const AGENT_CONVERSATION_START_TOOL_ID = 'agent_conversation_start'
export const AGENT_CONVERSATIONS_LIST_TOOL_ID = 'agent_conversations_list'

import { AGENT_TOOL_POLICY_BATCH_LIMIT, AGENT_TRIGGER_INPUT_TYPES } from '@nessie/schemas'

import { AGENT_TRIGGER_CONFIG_PROSE, LIFECYCLE_TOOL_DEFINITIONS } from './builtin-agent-lifecycle-tools.js'

export const AGENT_ADMIN_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'agent_list',
    category: 'agents',
    summary: 'List reachable agents and their channel bindings.',
    label: 'List Agents',
    personalAssistantOnly: true,
    description:
      'List the agents you can reach, with the channels each one already works '
      + 'in. This is how an agent NAME becomes the agentId that '
      + 'agent_bind_channel and agent_trigger_create require: call it first '
      + 'whenever the user refers to an existing agent ("put Hardware Watch in '
      + '#ops", "give the reporter a daily schedule") — you only already know an '
      + 'id for an agent you created in this same conversation, so never guess '
      + 'one. Each row links the agent as [Name](/admin/agents/<agentId>) and each '
      + 'channel it works in as [#label](/channels/<channelId>). The last path '
      + 'segment of the agent\'s link is the agentId that agent_read, agent_update, '
      + 'agent_bind_channel and agent_trigger_create take. The last path segment of '
      + 'a channel\'s link is the channelId that agent_bind_channel takes, and '
      + 'agent_trigger_create\'s targetChannelId; never pass one as the other. '
      + 'Owners and admins see every team-visible agent, including ones sitting in no channel, '
      + 'plus private agents they own; everybody else sees the agents working in '
      + 'channels they can see.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Optional name or role fragment to narrow the list, e.g. "hardware". '
            + 'Omit to see every agent you can reach.',
        },
      },
    },
    safe: true,
  },
  {
    id: 'agent_create',
    category: 'agents',
    summary: 'Create a shared agent with instructions and a tool policy.',
    label: 'Create Agent',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    description:
      'Create a new team-visible or private agent — a colleague with its own instructions, model, '
      + 'and tool policy — the same record the Agent Designer writes. The agent '
      + 'gets an owner-only home conversation when private; a team agent starts '
      + 'in no channel and an owner or admin puts it to work with agent_bind_channel. '
      + 'Any member can do this. Explicit-grant tools (browser, research, '
      + 'DeepWater, mailbox) are not toolPolicy keys: create the agent, then '
      + 'grant each one with agent_tool_access_set. The result links the new agent '
      + 'as [Name](/admin/agents/<agentId>): the last path segment of that link is the '
      + 'agentId agent_bind_channel, agent_update, agent_tool_access_set and '
      + 'agent_trigger_create take.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Display name for the agent.' },
        role: {
          type: 'string',
          description: 'Short role label, e.g. "researcher" (default "assistant").',
        },
        systemPrompt: {
          type: 'string',
          description: 'The standing instructions that define how this agent works.',
        },
        model: {
          type: 'string',
          description:
            'Model id from the models listed in your catalogue — the deployment catalogue '
            + 'or one of the person\'s own linked plans. Must be sent together with provider.',
        },
        provider: {
          type: 'string',
          description:
            'Provider/service id for the model, exactly as the catalogue writes it — a '
            + 'person\'s own plan is subscription/<key>. Must be sent together with model.',
        },
        modelSubscriptionId: {
          type: 'string',
          description:
            'Only when the person has two accounts linked at one provider: the '
            + 'modelSubscriptionId of the one this agent should spend, from the catalogue.',
        },
        effort: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'xhigh'],
          description: 'Reasoning effort. Carries no spend meaning.',
        },
        visibility: {
          type: 'string',
          enum: ['team', 'private'],
          description:
            'Who can find this agent. team is the default; private means only its creator.',
        },
        ownerUserId: {
          type: 'string',
          description:
            'Optional requested owner id. A private agent can only belong to the acting user.',
        },
        runLimits: {
          type: 'object',
          description:
            'Optional explicit per-run caps (tokens, tool calls, iterations, wall clock, cost). '
            + 'Omit to use the deployment backstop.',
        },
        toolPolicy: {
          type: 'object',
          description:
            'Optional per-tool allow/deny map, e.g. {"web_search": true}. '
            + 'Explicit-grant tools are rejected here; grant them with '
            + 'agent_tool_access_set once the agent exists.',
        },
      },
      required: ['name'],
    },
    safe: false,
  },
  {
    id: 'agent_read',
    category: 'agents',
    summary: 'Read one agent’s full configuration.',
    label: 'Read Agent',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    description:
      'Read everything an agent is configured with — its instructions, model, '
      + 'effort, run limits, tool policy, ownership and visibility — before you '
      + 'change any of it. Use agent_list to turn a name into an agentId first. '
      + 'You only see agents you could see in the Agents list; an agent you '
      + 'cannot reach reads as missing. A Nessie-managed agent (a Personal '
      + 'Assistant, or a built-in one like this Designer) answers with its '
      + 'configuration only — no activity, messages or other people’s channels.',
    parameters: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'The agent to read.' },
      },
      required: ['agentId'],
    },
    safe: true,
  },
  {
    id: 'agent_update',
    category: 'agents',
    summary: 'Rewrite an existing agent’s configuration.',
    label: 'Update Agent',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    description:
      'Change an existing agent: its name, role, instructions, model, effort, '
      + 'subscription, voice, exact consented local model binding, run limits, or tool policy. Read it with agent_read first and send only '
      + 'the fields that change — everything you omit is left exactly as it is, '
      + 'and toolPolicy is merged rather than replaced. Who may edit follows the '
      + 'agent: a private agent belongs only to its owner; a person-owned shared '
      + 'agent may be edited by its owner or organisation owners and admins; '
      + 'a team-owned one is editable by anyone who can '
      + 'reach it. Visibility cannot be changed after creation, explicit-grant '
      + 'tools (research, DeepWater, browser, mailbox) are refused here and '
      + 'granted one at a time with agent_tool_access_set, and Nessie-managed '
      + 'agents cannot be edited at all. When a change is refused, say who can '
      + 'make it.',
    parameters: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'The agent to change.' },
        name: { type: 'string', description: 'New display name.' },
        role: { type: 'string', description: 'New short role label.' },
        systemPrompt: {
          type: 'string',
          description: 'Replacement standing instructions, in full.',
        },
        model: {
          type: 'string',
          description:
            'Model id from the models listed in your catalogue — the deployment catalogue '
            + 'or one of the owner\'s own linked plans. Send together with provider.',
        },
        provider: {
          type: 'string',
          description:
            'Provider/service id, exactly as the catalogue writes it — a person\'s own '
            + 'plan is subscription/<key>. Send together with model.',
        },
        modelSubscriptionId: {
          type: 'string',
          description:
            'Only when the owner has two accounts linked at one provider: the '
            + 'modelSubscriptionId of the one this agent should spend, from the catalogue. '
            + 'Send null to use the selected model without a personal subscription.',
        },
        localInferenceBindingId: {
          type: 'string',
          description: 'An exact local-model binding which the agent owner has already consented to on their native host. You cannot create consent; use this only after its existing in-chat consent handoff completes.',
        },
        effort: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'xhigh'],
          description: 'Reasoning effort. Carries no spend meaning.',
        },
        runLimits: {
          type: 'object',
          description:
            'Explicit per-run caps (tokens, tool calls, iterations, wall clock, cost). '
            + 'Send null to fall back to the deployment backstop.',
        },
        toolPolicy: {
          type: 'object',
          description:
            'Per-tool allow/deny map merged into the current policy, e.g. '
            + '{"web_search": true, "http_fetch": false}. Use agent_tool_catalog '
            + 'for the keys. Explicit-grant tools are rejected.',
        },
        todosEnabled: {
          type: 'boolean',
          description:
            'Turn the agent’s to-do capability on or off. Organisation owners and admins '
            + 'only — say who can do it when refused.',
        },
        ownerUserId: {
          type: 'string',
          description:
            'Hand the agent to a different person, or send null to make it '
            + 'team-owned. Only its current owner or an organisation owner or admin may; '
            + 'private agents cannot be transferred at all.',
        },
        voiceName: {
          type: 'string',
          description: 'Voice selected for spoken replies, or null to clear it.',
        },
      },
      required: ['agentId'],
    },
    safe: false,
  },
  {
    id: 'agent_tool_catalog',
    category: 'agents',
    summary: 'List the tools an agent can be given, with their policy keys.',
    label: 'Agent Tool Catalogue',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    description:
      'The live list of tools a designed agent can be given in this team: '
      + 'the built-in tools and the organisation’s connected apps, each with the '
      + 'exact key to write in a toolPolicy and whether it is on or off by '
      + 'default. Call it before proposing or changing a tool policy so you name '
      + 'tools that actually exist here rather than ones you remember. It also '
      + 'distinguishes ordinary policy keys, protected grants and delegated operations. '
      + 'A restriction on a designed agent does not remove a tool from your own resolved toolset.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Optional fragment to narrow the list by tool name or key, e.g. "mail".',
        },
      },
    },
    safe: true,
  },
  {
    id: 'agent_tool_access_set',
    category: 'agents',
    summary: 'Grant or revoke a protected tool for an editable agent.',
    label: 'Set Agent Protected Tool Access',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    description: 'Grant or revoke protected builtin or connected-app tools using the requester\'s current authority. Inspect the agent and catalogue first. Name exactly one of toolRegistryEntryId (one tool) or toolRegistryEntryIds (up to 100 at once, all granted or none — a DeepCRM group, for instance). Deep Water research tools are granted through this verb like any other protected tool, to any agent the requester may administer; agent_deepwater_access_set is the shortcut that moves the whole ready bundle at once. project_operator is granted the same way: a capability, not a tool, that lets an agent such as a CTO set up projects and flows for the person talking to it, as that person.',
    parameters: {
      type: 'object',
      properties: {
        agentId: { type: 'string' },
        toolRegistryEntryId: {
          type: 'string',
          description: 'One registry id from agent_tool_access_inspect. Omit when giving toolRegistryEntryIds.',
        },
        toolRegistryEntryIds: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: AGENT_TOOL_POLICY_BATCH_LIMIT,
          description: 'Up to 100 distinct registry ids, written together or not at all. Omit when giving toolRegistryEntryId.',
        },
        enabled: { type: 'boolean' },
      },
      // Exactly one of the two ids: a top-level oneOf is not accepted by every
      // provider's schema dialect, so the handler enforces it and says so.
      required: ['agentId', 'enabled'],
    },
    safe: false,
  },
  { id: 'agent_tool_access_inspect', category: 'agents', summary: 'Inspect protected tool access for an agent.', label: 'Inspect Agent Protected Tool Access', personalAssistantOnly: true, identityDelegatedOnly: true, description: 'Shows protected builtin and active connector tools, and the project_operator capability with what it lets an agent do, each with its exact registry id and whether the target agent currently has that grant.', parameters: { type: 'object', properties: { agentId: { type: 'string' } }, required: ['agentId'] }, safe: true },
  { id: 'agent_deepwater_access_set', category: 'agents', summary: 'Grant or revoke the complete DeepWater bundle.', label: 'Set Agent DeepWater Access', personalAssistantOnly: true, identityDelegatedOnly: true, description: 'Moves the whole ready DeepWater bundle for one agent and team in a single call. This is a convenience, not the only path: agent_tool_access_set grants or revokes an individual DeepWater tool, and revoking one is refused while another still depends on it.', parameters: { type: 'object', properties: { agentId: { type: 'string' }, teamId: { type: 'string' }, enabled: { type: 'boolean' } }, required: ['agentId', 'teamId', 'enabled'] }, safe: false },
  ...AGENT_AVATAR_TOOL_DEFINITIONS,
  {
    id: 'agent_bind_channel',
    category: 'agents',
    summary: 'Bind an existing agent to a channel.',
    label: 'Bind Agent To Channel',
    personalAssistantOnly: true,
    description:
      'Put an agent to work in a channel, so it reads and answers there. '
      + 'Organisation owners and admins only, and only in a channel the requester is a member '
      + 'of; a Personal Assistant DM cannot take another agent. Use channel_find '
      + 'for the channelId, and agent_list for the agentId of an agent the user '
      + 'named.',
    parameters: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'The agent to bind.' },
        channelId: { type: 'string', description: 'The channel it should work in.' },
      },
      required: ['agentId', 'channelId'],
    },
    safe: false,
  },
  {
    id: 'pa_join_channel',
    category: 'channels',
    summary: 'Add the requesting user’s Personal Assistant to a shared channel.',
    label: 'Add Personal Assistant To Channel',
    personalAssistantOnly: true,
    description:
      'Make your Personal Assistant available in a shared channel you already belong to. '
      + 'This adds only your own PA presence; it cannot add another member’s assistant. '
      + 'Use channel_find first when you only know the channel name.',
    parameters: {
      type: 'object',
      properties: {
        channelId: { type: 'string', description: 'The channel where your assistant should be present.' },
      },
      required: ['channelId'],
    },
    safe: false,
  },
  {
    id: 'agent_trigger_create',
    category: 'scheduling',
    summary: 'Create a trigger for an existing bound agent.',
    label: 'Create Agent Trigger',
    personalAssistantOnly: true,
    projectOperator: true,
    description:
      'Give an agent a trigger, one of the types in config below, acting as the person asking you '
      + 'with exactly their rights. Organisation owners and admins only, and '
      + 'the agent must already be bound to the target channel. An agent working in a project channel '
      + 'may set up triggers only in that project: for itself, or for an agent in one of its channels. '
      + 'A ticket_changed or document_changed trigger is checked '
      + 'field by field, and a refusal names the field and what exists instead. Get the agentId '
      + 'from agent_list when the user named the agent. To schedule a one-off '
      + 'reminder for yourself instead, use schedule_task — that needs no organisation management rights. The '
      + 'result links the trigger as [Name](/admin/automations/triggers/<triggerId>), the '
      + 'agent it fires as [Name](/admin/agents/<agentId>) and the channel it posts '
      + 'into as [#label](/channels/<channelId>): the triggerId agent_trigger_update '
      + 'and agent_trigger_delete take is the last path segment of the trigger\'s '
      + '/admin/automations/triggers/… link, which is never an agent\'s: an agentId is only '
      + 'ever read from an /admin/agents/<agentId> link.',
    parameters: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'The agent the trigger fires.' },
        // Both generated from `AgentTriggerConfigInputSchema`, the union the
        // create surfaces accept: a type is offered exactly when it has an arm.
        type: { type: 'string', enum: [...AGENT_TRIGGER_INPUT_TYPES], description: 'Kind of trigger.' },
        name: { type: 'string', description: 'Short name shown on the Triggers page.' },
        description: { type: 'string', description: 'What this trigger is for.' },
        enabled: {
          type: 'boolean',
          description: 'Create it paused with false (default true).',
        },
        config: { type: 'object', description: AGENT_TRIGGER_CONFIG_PROSE },
        nextRunAt: {
          type: 'string',
          description: 'ISO 8601 time for the first run (scheduled/interval).',
        },
        targetChannelId: {
          type: 'string',
          description: 'Channel the run posts into. The agent must be bound to it.',
        },
        targetThreadId: {
          type: 'string',
          description: 'Thread the run posts into, instead of the channel default.',
        },
      },
      required: ['agentId', 'type'],
    },
    safe: false,
  },
  ...LIFECYCLE_TOOL_DEFINITIONS,
  {
    id: AGENT_CONVERSATION_START_TOOL_ID,
    category: 'agents',
    summary: 'Start a separate conversation with an agent and give it a job.',
    label: 'Start Agent Conversation',
    personalAssistantOnly: true,
    description:
      'Start a NEW, separate conversation with another agent and send it a job. The '
      + 'conversation is its own chat with its own context, so it runs on its own while '
      + 'this one carries on — use it for work that should go away and happen (a piece '
      + 'of research, a report, a long task) or for a topic that deserves its own thread '
      + 'with that agent, rather than making the person wait here. Name the agent as the '
      + 'person named it; call agent_list first if you do not already hold its id. '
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
    personalAssistantOnly: true,
    description:
      'List the conversations with one agent that you can see, newest activity first, '
      + 'each with where it lives, whether it is running and its thread id. This is the '
      + 'answer to "what is X working on?" and it is how a conversation NAME becomes the '
      + 'thread id conversation_reference takes — call it rather than guessing an id. '
      + 'It shows only what the person you are acting for may read.',
    parameters: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          description: 'The agent whose conversations to list, by name or agentId.',
        },
      },
      required: ['agent'],
    },
    safe: true,
  },
]
