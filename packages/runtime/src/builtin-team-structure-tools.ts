import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * A real Team owns product projects and channels. Project reads and creation
 * remain in the original admitted Team. Organisation owners and admins may
 * create a separate Team through the original interactive person's UOA relay
 * or the installed local directory authority; product content is created only
 * after explicitly entering that new Team.
 *
 * They are `personalAssistantOnly` (not `identityDelegatedOnly`): standing up a
 * project is provisioning, the same tier as `channel_create`, so the Personal
 * Assistant reaches them too. `identityDelegatedOnly` is the narrower marker
 * for the *design* verbs that belong to the Agent Designer alone.
 */
export const TEAM_STRUCTURE_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'project_list',
    category: 'projects',
    summary: 'List the projects you can reach in the current team.',
    label: 'List Projects',
    personalAssistantOnly: true,
    projectOperator: true,
    description:
      'List the projects the person asking you can reach in the current team. This is '
      + 'how a project or team NAME becomes the projectId project tools need and '
      + 'the teamId channel_create needs — do not ask the user for an id, and do '
      + 'not invent one. Each row links the project as [Name](/projects/<projectId>) '
      + '— the last path segment of that link is the projectId — and names its '
      + 'owning team as "Name" (teamId=<teamId>). An organisation owner or admin sees '
      + 'every project in that team; anybody else sees their memberships and public projects.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Optional: narrow the list to projects or teams whose name matches.',
        },
      },
    },
    safe: true,
  },
  {
    // The read a ticket trigger's config is built from: without it the
    // Designer guesses board, column and channel ids. Identity-delegated like
    // agent_read — it acts as the person in the Designer's home DM and answers
    // only what that person can see.
    id: 'project_structure_read',
    category: 'projects',
    summary: 'Read a project’s boards and columns, channels and document spaces.',
    label: 'Read Project Structure',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    projectOperator: true,
    description:
      'Read what a project is made of, as the person asking you sees it, before you set up work in it: '
      + 'its boards with every column and its '
      + 'category (todo, in_progress, review, done), the channels in it you can read with their visibility, '
      + 'and its document spaces with their top-level folders. Pass agentId to see which channels that '
      + 'agent is already in. A ticket_changed trigger needs a board, its start-work columns and a public '
      + 'channel the agent is in; a document_changed trigger a document space (or one of its folders) and '
      + 'the same kind of channel. Take them from here rather than guessing. Only what you can see is listed. '
      + 'Resolve the projectId with project_list.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'The project, from project_list.' },
        agentId: {
          type: 'string',
          description: 'Optional: the agent whose channel placements to show, from agent_list.',
        },
      },
      required: ['projectId'],
    },
    safe: true,
  },
  {
    id: 'project_create',
    category: 'projects',
    summary: 'Create a project, owned by the user.',
    label: 'Create Project',
    personalAssistantOnly: true,
    projectOperator: true,
    description:
      'Create a new project in the current organisation, acting as the person '
      + 'asking you with exactly their rights. They become its '
      + 'only member; nobody else is added. Any member may create one in a team '
      + 'they belong to. Resolve an existing team with project_list and pass its '
      + 'teamId. The project starts with its own #general channel; do not create '
      + 'another channel for it unless the person asked for one. It also starts with '
      + 'one board, whose columns the result lists by id: rename and recategorise '
      + 'them with ticket_board_column_update, and add any with '
      + 'ticket_board_column_create, rather than making a second board. The result links '
      + 'the new project as [Name](/projects/<projectId>): the last path segment '
      + 'of that link is the projectId channel_create and project tools take. It '
      + 'names the team the project is in as "Name" (teamId=<teamId>), the '
      + 'teamId channel_create takes with it.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'The project name, e.g. "Marketing".',
        },
        teamId: {
          type: 'string',
          description: 'The existing team the project belongs to, from project_list.',
        },
      },
      required: ['name', 'teamId'],
    },
    safe: false,
  },
  {
    id: 'team_create',
    category: 'projects',
    summary: 'Create a separate team in the current organisation.',
    label: 'Create Team',
    personalAssistantOnly: true,
    projectOperator: true,
    description:
      'Create a separate team in the current organisation as the original interactive person. '
      + 'Organisation owners and admins may do this. UnlikeOtherAI creates and authorizes a hosted team; '
      + 'an installation without SSO uses its directory authority. The creator joins the new team. '
      + 'Its projects and channels start empty. The result names it as "Name" (teamId=<teamId>). '
      + 'Ask the person to switch to that team before creating its projects or channels.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'The team name, e.g. "Campaigns".',
        },
        slug: {
          type: 'string',
          description: 'Optional hosted team address label, validated and stored only by UnlikeOtherAI.',
        },
      },
      required: ['name'],
    },
    safe: false,
  },
]
