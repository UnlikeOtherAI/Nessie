import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { listLiveProgress, stopLiveProgress, type LiveProgressOwner } from '@nessie/team-admin'
import { z } from 'zod'

import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/**
 * The person's own live progress (docs/standards/live-progress.md): the two
 * things Settings › Notifications does with it, over the same functions.
 */

const TEAM_REQUIRED = { code: 'TEAM_REQUIRED', error: 'Select a team to see the live progress on this person\'s phone.' }

const ownerOf = ({ actorContext }: McpToolContext): LiveProgressOwner | null => {
  const teamId = selectedTeamIdOf(actorContext.tenant)
  return actorContext.actor.actorType === 'user' && isSelectedTeam(teamId)
    ? { organizationId: actorContext.tenant.organizationId, teamId, userId: actorContext.actor.actorId }
    : null
}

export const liveProgressTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_live_progress_list',
    title: 'List live progress',
    effect: 'read',
    description: 'The pieces of agents\' work this person follows on their phone right now, with how far each is. '
      + 'An agent starts one when they ask it for live progress in a conversation.',
    inputSchema: {},
    run: async (context) => {
      requireScope(context.scopes, 'channels_read')
      const owner = ownerOf(context)
      return owner ? { liveProgress: await listLiveProgress(context.prisma, owner) } : TEAM_REQUIRED
    },
  },
  {
    name: 'nessie_live_progress_stop',
    title: 'Stop live progress',
    effect: 'write',
    description: 'Take one live progress off this person\'s phone, or all of them without `id`. '
      + 'The work itself goes on.',
    inputSchema: { id: z.string().uuid().optional().describe('From nessie_live_progress_list.') },
    run: async (context, input) => {
      requireScope(context.scopes, 'channels_write')
      const owner = ownerOf(context)
      if (!owner) return TEAM_REQUIRED
      return { stopped: await stopLiveProgress(context.prisma, owner,
        typeof input.id === 'string' ? { id: input.id } : {}) }
    },
  },
]
