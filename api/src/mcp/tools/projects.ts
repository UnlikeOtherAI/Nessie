import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor } from '@nessie/schemas'
import { listProjectsForUser } from '@nessie/team-admin'
import { z } from 'zod'

import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/**
 * Where an agent starts: the projects this person can open.
 *
 * Every board and ticket tool takes a `projectId`, and before this an agent had
 * no way to learn one — a person had to paste an id out of a URL before
 * "create a ticket" could mean anything. It reads through the same function
 * `GET /api/v1/tasks/projects` and the Personal Assistant's `project_list` call, inside
 * the team the credential was approved in: an organisation owner or admin sees
 * every project of that team, anyone else the ones they are a member of and
 * the team's public ones. Never another team's.
 */
export const projectTools = (): McpToolDefinition[] => [
  {
    description:
      'List the projects this account can open, in the team it was connected '
      + 'in. Every board and ticket lives in a project: use a project id with '
      + 'nessie_board_list to find its boards, and nessie_space_list to find its '
      + 'document spaces. `query` narrows by project name.',
    effect: 'read',
    inputSchema: { query: z.string().trim().min(1).max(200).optional() },
    title: 'List projects',
    name: 'nessie_project_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const projects = await listProjectsForUser(context.prisma, {
        isOrganizationAdmin: isAdminActor(context.actorContext),
        organizationId: context.actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(context.actorContext.tenant),
        userId: context.actorContext.actor.actorId,
      })
      // A filter over the already-authorized list, never a second query.
      const needle = typeof input.query === 'string' ? input.query.toLowerCase() : null
      return {
        projects: projects
          .filter((project) => !needle || project.name.toLowerCase().includes(needle))
          .map((project) => ({
            description: project.description,
            id: project.id,
            name: project.name,
            visibility: project.visibility,
          })),
      }
    },
  },
]
