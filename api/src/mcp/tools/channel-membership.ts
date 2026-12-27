import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { parseChannelId } from '@nessie/schemas'
import { z } from 'zod'

import { publishDirectoryChange } from '../../realtime/publish-invalidation.js'
import { removeMemberFromChannel, type ChannelMemberChange } from '../../services/channel-members.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/**
 * A person's own membership of a room (Channels). Leaving is the one membership
 * write here: it needs no authority over the channel, and it is the same service
 * call Leave channel makes on the page, with the same refusals and audit record.
 */

const TEAM_REQUIRED = { code: 'TEAM_REQUIRED', error: 'Select a team before leaving a channel.' }
const NOT_FOUND = { code: 'CHANNEL_NOT_FOUND', error: 'Channel not found, or you are not in it.' }

// The answers a person leaving on their own can meet. The other arms of
// `ChannelMemberChange` belong to adding or removing somebody else.
const refusal = (kind: Exclude<ChannelMemberChange['kind'], 'changed'>) => {
  if (kind === 'system_managed') {
    return { code: 'CHANNEL_SYSTEM_MANAGED', error: 'System-managed conversations cannot be modified.' }
  }
  if (kind === 'dm_members_fixed') {
    return { code: 'CHANNEL_DM_MEMBERS_FIXED', error: 'Direct messages cannot be left.' }
  }
  return NOT_FOUND
}

export const channelMembershipTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_channels_leave',
    title: 'Leave a channel',
    // Removing a membership, so it runs through the delete runner: a protected
    // channel cannot be read again until the person is let back in.
    effect: 'delete',
    description:
      'Leave one channel of the selected team as the connected person, as Leave channel in its details does. '
      + 'Only their own membership is removed. To rejoin a protected channel they have to request access. '
      + 'Direct messages and system-managed conversations cannot be left.',
    inputSchema: {
      channelId: z.string().uuid().describe('A room from nessie_channels_list that the connected person is in.'),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'channels_write')
      const { actorContext } = context
      const teamId = selectedTeamIdOf(actorContext.tenant)
      if (actorContext.actor.actorType !== 'user' || !isSelectedTeam(teamId)) return TEAM_REQUIRED
      const channelId = String(input.channelId)
      const result = await removeMemberFromChannel(context.prisma, actorContext, {
        channelId,
        userId: actorContext.actor.actorId,
      })
      if (result.kind !== 'changed') return refusal(result.kind)
      if (context.realtime) {
        publishDirectoryChange(context.realtime, actorContext, { kind: 'channel', id: parseChannelId(channelId) })
      }
      return { left: true, channelId }
    },
  },
]
