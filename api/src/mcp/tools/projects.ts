import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, ProjectAbbreviationSchema, type ProjectRecord } from '@nessie/schemas'
import {
  canModifyProject, createProjectForUser, listProjectsForUser, mapProjectRecord, ProjectAbbreviationTakenError,
  ProjectValidationError, updateProjectFields,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitAuditEvent } from '../../services/audit.js'
import { recheckAgentTeamAccess } from '../../services/mcp-agent/agent-write-access.js'
import { withProjectSharedTeams } from '../../services/project-shared-teams.js'
import { taskActorFromContext } from '../../services/task-labels.js'
import { ticketWorkViewerEntitlements } from '../../services/ticket-work-viewer.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { PROJECT_NOT_REACHABLE, projectAccess } from './boards.js'

const ABBREVIATION = 'What the project’s ticket keys start with, ERP in ERP-42: 2 to 10 letters A to Z and digits, '
  + 'starting with a letter, and unique among the team’s projects. Lower case is raised.'
const SHARED_TEAMS = '`sharedTeams` are the other teams its boards are shared with, each by its external team id and '
  + 'the address of its picture.'
const NAME = z.string().trim().min(1).max(200)
const DESCRIPTION = z.string().trim().max(500)
const VISIBILITY = z.enum(['public', 'protected'])
  .describe('public: anyone in the team can read it. protected: its members only.')

const viewerOf = (context: McpToolContext) => ({
  isOrganizationAdmin: isAdminActor(context.actorContext),
  organizationId: context.actorContext.tenant.organizationId,
  teamId: selectedTeamIdOf(context.actorContext.tenant),
  userId: context.actorContext.actor.actorId,
})

const projectView = (project: ProjectRecord) => ({
  abbreviation: project.abbreviation,
  description: project.description,
  id: project.id,
  name: project.name,
  visibility: project.visibility,
  ...(project.archivedAt ? { archivedAt: project.archivedAt } : {}),
  sharedTeams: project.sharedTeams ?? [],
})

const readProject = async (context: McpToolContext, projectId: string) => {
  const project = (await listProjectsForUser(context.prisma, viewerOf(context))).find(({ id }) => id === projectId)
  if (!project) return null
  const [record] = await withProjectSharedTeams(context.prisma, viewerOf(context), [project])
  return record ? projectView(record) : null
}

const refusalOf = (error: unknown) => {
  if (error instanceof ProjectAbbreviationTakenError) return { code: 'PROJECT_ABBREVIATION_TAKEN', error: error.message }
  if (error instanceof ProjectValidationError) return { code: 'PROJECT_INVALID', error: error.message }
  throw error
}

const invalid = (error: z.ZodError) => ({
  code: 'MCP_TOOL_INPUT_INVALID', error: error.issues[0]?.message ?? 'Invalid project fields.',
})

const CreateInput = z.object({
  name: NAME,
  abbreviation: ProjectAbbreviationSchema.optional(),
  description: DESCRIPTION.optional(),
  visibility: VISIBILITY.optional(),
}).strict()

const UpdateInput = z.object({
  projectId: z.string().uuid(),
  name: NAME.optional(),
  abbreviation: ProjectAbbreviationSchema.optional(),
  description: DESCRIPTION.nullable().optional(),
  visibility: VISIBILITY.optional(),
}).strict()

/** The offered abbreviation is plain text; the run parses it, so a program reads why one was refused. */
const abbreviationField = z.string().max(40).optional()

/**
 * Where an agent starts: the projects this person can open, and changing them.
 *
 * Every board and ticket tool takes a `projectId`, and before this an agent had
 * no way to learn one — a person had to paste an id out of a URL before
 * "create a ticket" could mean anything. It reads through the same function
 * `GET /api/v1/tasks/projects` and the Personal Assistant's `project_list` call, inside
 * the team the credential was approved in: an organisation owner or admin sees
 * every project of that team, anyone else the ones they are a member of and
 * the team's public ones. Never another team's. Creating and changing one run
 * the functions the project routes run, for the same people.
 */
export const projectTools = (): McpToolDefinition[] => [
  {
    description:
      'List the projects this account can open, in the team it was connected '
      + 'in. Every board and ticket lives in a project: use a project id with '
      + 'nessie_board_list to find its boards, and nessie_space_list to find its '
      + 'document spaces. `query` narrows by project name or abbreviation (the ERP of ticket ERP-42). '
      + SHARED_TEAMS,
    effect: 'read',
    inputSchema: { query: z.string().trim().min(1).max(200).optional() },
    title: 'List projects',
    name: 'nessie_project_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const projects = await listProjectsForUser(context.prisma, viewerOf(context))
      // A filter over the already-authorized list, never a second query.
      const needle = typeof input.query === 'string' ? input.query.toLowerCase() : null
      const matching = projects.filter((project) => !needle || project.name.toLowerCase().includes(needle)
        || project.abbreviation?.toLowerCase() === needle)
      return {
        projects: (await withProjectSharedTeams(context.prisma, viewerOf(context), matching)).map(projectView),
      }
    },
  },
  {
    description: `Read one project: its name, abbreviation, description and visibility. ${SHARED_TEAMS}`,
    effect: 'read',
    requiredScope: 'boards_read',
    inputSchema: { projectId: z.string().uuid().describe('A project from nessie_project_list.') },
    title: 'Read a project',
    name: 'nessie_project_get',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const project = await readProject(context, input.projectId as string)
      return project ? { project } : { error: PROJECT_NOT_REACHABLE }
    },
  },
  {
    description: 'Create a project in the team this account is connected in, with a default board and its own #general '
      + 'channel. This account becomes its owner. Without an abbreviation one is made from the name.',
    effect: 'write',
    requiredScope: 'boards_write',
    strictInput: true,
    inputSchema: {
      name: NAME,
      abbreviation: abbreviationField.describe(ABBREVIATION),
      description: DESCRIPTION.optional().describe('What the project is for. Everyone in the team can read it.'),
      visibility: VISIBILITY.optional(),
    },
    title: 'Create a project',
    name: 'nessie_project_create',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const parsed = CreateInput.safeParse(input)
      if (!parsed.success) return invalid(parsed.error)
      const { description, ...fields } = parsed.data
      const viewer = viewerOf(context)
      if (!await context.prisma.$transaction((tx) =>
        recheckAgentTeamAccess(tx, context.actorContext, 'boards_write'))) {
        return { error: 'This connection may no longer create projects in this team.' }
      }
      let created: ProjectRecord
      try {
        created = await createProjectForUser(context.prisma, {
          ...fields, ...(description ? { description } : {}),
          organizationId: viewer.organizationId, selectedTeamId: viewer.teamId, teamId: viewer.teamId,
          userId: viewer.userId,
          resolveLiveEntitlements: () =>
            ticketWorkViewerEntitlements(context.prisma, context.actorContext, context.humanAuthority),
        })
      } catch (error) {
        return refusalOf(error)
      }
      await emitAuditEvent(context.prisma, {
        ...context.auditRequest, actorContext: context.actorContext,
        action: 'project.created', resourceType: 'project', resourceId: created.id, outcome: 'success',
      })
      return { project: projectView(created) }
    },
  },
  {
    description: 'Change a project’s name, abbreviation, description or visibility. Needs a project this account can '
      + 'change. A new abbreviation renames every ticket key of the project at once (ERP-42 becomes OPS-42); ticket '
      + 'numbers, ids and links stay as they are, and the old keys stop finding tickets.',
    effect: 'write',
    requiredScope: 'boards_write',
    strictInput: true,
    inputSchema: {
      projectId: z.string().uuid().describe('A project from nessie_project_list.'),
      name: NAME.optional(),
      abbreviation: abbreviationField.describe(ABBREVIATION),
      description: DESCRIPTION.nullable().optional().describe('What the project is for, or null to clear it.'),
      visibility: VISIBILITY.optional(),
    },
    title: 'Update a project',
    name: 'nessie_project_update',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const parsed = UpdateInput.safeParse(input)
      if (!parsed.success) return invalid(parsed.error)
      const { projectId, ...fields } = parsed.data
      if (Object.values(fields).every((value) => value === undefined)) {
        return { error: 'No updatable fields were provided.' }
      }
      const project = await projectAccess(context, projectId, 'board-create')
      if (!project || !await canModifyProject(
        context.prisma, taskActorFromContext(context.actorContext, context.taskEventOrigin), project.id)) {
        return { error: PROJECT_NOT_REACHABLE }
      }
      try {
        const updated = await updateProjectFields(context.prisma, project.id, {
          ...(fields.name === undefined ? {} : { name: fields.name }),
          ...(fields.abbreviation === undefined ? {} : { abbreviation: fields.abbreviation }),
          ...(fields.description === undefined ? {} : { description: fields.description || null }),
          ...(fields.visibility === undefined ? {} : { visibility: fields.visibility }),
        })
        await emitAuditEvent(context.prisma, {
          ...context.auditRequest, actorContext: context.actorContext,
          action: 'project.updated', resourceType: 'project', resourceId: updated.id, outcome: 'success',
        })
        const [record] = await withProjectSharedTeams(context.prisma, viewerOf(context), [mapProjectRecord(updated)])
        return { project: projectView(record!) }
      } catch (error) {
        return refusalOf(error)
      }
    },
  },
]
