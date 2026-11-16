import { AGENT_MODEL_TIERS, AGENT_STORE_CATEGORIES } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * The Agent Store from conversation: find a ready-made agent, read what it
 * would bring, and hire it for the person asking. Each calls the function the
 * store's own route calls, with that route's authorisation, as the live
 * requester in their selected team (docs/standards/agent-store.md → "Agent
 * tools"). Act-as-user verbs, so the Personal Assistant holds them and the
 * Head of HR receives them through its derived identity-delegated set.
 */
export const AGENT_STORE_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [{
  id: 'agent_store_search',
  category: 'agents',
  label: 'Search Agents for hire',
  summary: 'Find ready-made agents in Agents for hire that the person may hire.',
  description: 'List the agents for hire the requesting person may see in their selected team, matched by the '
    + 'store’s own search for a free-text query, optionally narrowed to a category or audience; with no query, '
    + 'the store’s shelves. Returns each agent’s name, role, summary, category, who it is shared with and how it '
    + 'was checked, whether it already works in this team, its slug and its store link. Bounded and paged. An '
    + 'empty result for one phrase is not proof that nothing fits: try the job in other words or a category.',
  personalAssistantOnly: true,
  requiresLiveRequester: true,
  safe: true,
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', maxLength: 200, description: 'What the agent should do, in plain words.' },
      category: { type: 'string', enum: [...AGENT_STORE_CATEGORIES], description: 'Optional store category.' },
      audience: {
        type: 'string',
        enum: ['all', 'global', 'organization', 'team'],
        description: 'Optional: only agents shared publicly, in this organisation, or in this team.',
      },
      limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Results per page (default 20).' },
      offset: { type: 'integer', minimum: 0, maximum: 1000, description: 'Results to skip, for the next page.' },
    },
  },
}, {
  id: 'agent_store_read',
  category: 'agents',
  label: 'Read an agent for hire',
  summary: 'Read what one store agent does, comes with and would still need here.',
  description: 'Read one agent for hire by slug: its description, version, what it comes with (items by kind '
    + 'with titles), and its hire plan for this team — the recommended model level, tools offered, apps with '
    + 'their connected state, access it will still need and schedules. Says whether the person may hire it '
    + 'and, if not, why. Pass itemId to read one item’s text as the agent would be given it, bounded.',
  personalAssistantOnly: true,
  requiresLiveRequester: true,
  safe: true,
  parameters: {
    type: 'object',
    properties: {
      slug: { type: 'string', description: 'The slug from agent_store_search or the store link.' },
      itemId: { type: 'string', format: 'uuid', description: 'Optional: one item to read in full.' },
    },
    required: ['slug'],
  },
}, {
  id: 'agent_store_hire',
  category: 'agents',
  label: 'Hire an agent from Agents for hire',
  summary: 'Hire a store agent for the person, just for them or for the whole team.',
  description: 'Hire an agent from Agents for hire as the requesting person, in their selected team: worksFor "me" is a '
    + 'private agent only they can see and message; "team" lets everyone in the team message it and lets it work '
    + 'in shared channels. This cannot be changed afterwards. Anything omitted takes the hire dialog’s default: '
    + 'the listing’s name, its recommended model level, every offered tool, every connected app and everything '
    + 'it comes with. Schedules arrive switched off. Returns the new agent’s link, what it still needs and how '
    + 'many schedules arrived.',
  personalAssistantOnly: true,
  requiresLiveRequester: true,
  safe: false,
  parameters: {
    type: 'object',
    properties: {
      slug: { type: 'string', description: 'The slug from agent_store_search or agent_store_read.' },
      worksFor: { type: 'string', enum: ['me', 'team'], description: 'Who the agent works for.' },
      name: { type: 'string', maxLength: 80, description: 'Optional name; defaults to the listing’s.' },
      modelTier: {
        type: 'string',
        enum: [...AGENT_MODEL_TIERS],
        description: 'Optional level of the organisation’s models; defaults to the recommended one.',
      },
      provider: { type: 'string', description: 'With model: the person’s own model instead of a level.' },
      model: { type: 'string', description: 'With provider: the person’s own model instead of a level.' },
      modelSubscriptionId: {
        type: 'string', format: 'uuid', description: 'With provider and model: which of their linked plans pays.',
      },
      include: {
        type: 'object',
        description: 'Optional: leave out parts of what it comes with (each defaults to true).',
        properties: {
          documents: { type: 'boolean' },
          learned: { type: 'boolean' },
          checklists: { type: 'boolean' },
          schedules: { type: 'boolean' },
        },
      },
      tools: {
        type: 'array', items: { type: 'string' },
        description: 'Optional: the offered tool ids to switch on; defaults to every offered tool.',
      },
      apps: {
        type: 'array', items: { type: 'string' },
        description: 'Optional: catalogue keys of connected apps to switch on; defaults to every connected one.',
      },
    },
    required: ['slug', 'worksFor'],
  },
}]
