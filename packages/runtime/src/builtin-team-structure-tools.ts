import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Team structure: the projects and teams a channel lives inside.
 *
 * A channel is attached to a team, and a team to a project, so "give this agent
 * its own place to work" can need all three. `channel_create` already existed;
 * these two are the containers above it, and `project_list` is the read that
 * turns "the Marketing project" into the id they take — the same rule that
 * gave `agent_bind_channel` its `agent_list`.
 *
 * Any organisation member may create a project, in a team they are a member of
 * (`createProjectForUser`; an organisation owner or admin may place one in any
 * team). Creating a team stays an organisation-owner action (`POST /api/v1/identity/teams`
 * is `requireOrgAdmin`). Like the connector tools, both stay VISIBLE to everybody
 * and refuse in words naming who can do it, rather than letting an agent claim
 * it has no such capability. `project_list` mirrors `GET /api/v1/tasks/projects`, which
 * any member may call.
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
    summary: 'List the projects you can reach and the teams inside them.',
    label: 'List Projects',
    personalAssistantOnly: true,
    projectOperator: true,
    description:
      'List the projects the person asking you can reach, each with the teams inside it. This is '
      + 'how a project or team NAME becomes the projectId team_create needs and '
      + 'the teamId channel_create needs — do not ask the user for an id, and do '
      + 'not invent one. Each row links the project as [Name](/projects/<projectId>) '
      + '— the last path segment of that link is the projectId — and names its '
      + 'teams as "Name" (teamId=<teamId>). Only the selected team’s projects: an organisation owner '
      + 'or admin sees all of them; anybody else sees the public ones and those they belong to.',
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
      'Create a new project in the current team, acting as the person '
      + 'asking you with exactly their rights. They become its '
      + 'only member; nobody else is added. Any member may create one in a team '
      + 'they belong to. It is created in the team you are working in, so a name is '
      + 'all it needs; teamId, when you pass one, must be that team. When the person '
      + 'may already have a project by that name, check project_list first. The '
      + 'project starts with its own #general channel; do not create '
      + 'another channel for it unless the person asked for one. It also starts with '
      + 'one board, whose columns the result lists by id: rename and recategorise '
      + 'them with ticket_board_column_update, and add any with '
      + 'ticket_board_column_create, rather than making a second board. The result links '
      + 'the new project as [Name](/projects/<projectId>): the last path segment '
      + 'of that link is the projectId channel_create and team_create take. It '
      + 'names the team the project is in as "Name" (teamId=<teamId>), the '
      + 'teamId channel_create takes with it. A new project has no plan yet: when '
      + 'you can read the grill-me skill, offer once to plan it with the person as '
      + 'that skill describes.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'The project name, e.g. "Marketing".',
        },
        abbreviation: {
          type: 'string',
          description: 'Optional: what its ticket keys start with, MKT in MKT-12. 2 to 10 letters A to Z and digits, '
            + 'starting with a letter, unique in the team. Omitted, one is made from the name.',
        },
        teamId: {
          type: 'string',
          description: 'Optional: the team you are working in, from project_list; omitted, that team.',
        },
      },
      required: ['name'],
    },
    safe: false,
  },
  {
    id: 'project_delete',
    category: 'projects',
    summary: 'Soft-delete a project and its ordinary channels as the requesting person.',
    label: 'Delete Project',
    personalAssistantOnly: true,
    requiresLiveRequester: true,
    description: 'Delete the named project only on the person’s live request in your private conversation. '
      + 'Resolve projectId with project_list. This uses the person’s current selected-team rights, '
      + 'soft-deletes the project and its ordinary channels, and retains their history. '
      + 'Knowledge spaces or pages, executors and UOA-bound teams can block deletion; report every '
      + 'returned block without deleting those resources or bypassing it. Never delete a project '
      + 'to hide a failed run. This is unavailable to ordinary agents and unattended work.',
    parameters: { type: 'object', properties: {
      projectId: { type: 'string', description: 'The exact project, resolved with project_list.' },
    }, required: ['projectId'] },
    safe: false,
  },
  {
    id: 'team_create',
    category: 'projects',
    summary: 'Create a team inside a project, owned by the user.',
    label: 'Create Team',
    personalAssistantOnly: true,
    projectOperator: true,
    description:
      'Create a team inside a project, acting as the person asking you with '
      + 'exactly their rights. They become its only member and its '
      + 'owner; nobody else is added. Organisation owners and admins only. Channels attach '
      + 'to a team, so this is what makes a project able to hold one — pass the '
      + 'returned teamId to channel_create. Resolve projectId with project_list, '
      + 'or read it from the /projects/… link project_create returned (its last '
      + 'path segment). The result names the team as "Name" (teamId=<teamId>) '
      + 'and links the project it is in.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'The team name, e.g. "Campaigns".',
        },
        projectId: {
          type: 'string',
          description: 'The project this team belongs to. Not used with organizationWide.',
        },
        organizationWide: {
          type: 'boolean',
          description: 'Make it an organisation-wide team: everyone in the organisation is in '
            + 'it, in its own new project. Only when asked for one.',
        },
      },
      required: ['name'],
    },
    safe: false,
  },
]
