import { channelInTeamWhere } from '@nessie/db'
import { channelReferenceProjectSelect, type ChannelReferenceSource } from '../channel-reference.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { recordChannelDirectoryRead } from './message-search-basis.js'
import { formatQualifiedChannelMarkdownLink } from './tool-output.js'

type BoundChannelReference = ChannelReferenceSource & { id: string }

/** Add canonical project names to binding IDs already admitted by the shared agent reader. */
export const resolveBoundChannelReferences = async (
  context: BuiltinToolRuntimeContext, channelIds: string[],
): Promise<Map<string, BoundChannelReference>> => {
  if (channelIds.length === 0) return new Map()
  const channels = await context.prisma.channel.findMany({
    where: {
      id: { in: [...new Set(channelIds)] }, organizationId: context.channel.organizationId,
      AND: [channelInTeamWhere(resolveRunTeamId(context), resolveEffectiveUserId(context))], deletedAt: null,
    },
    select: { id: true, label: true, slug: true, type: true, visibility: true, ...channelReferenceProjectSelect },
  })
  recordChannelDirectoryRead(context, channels)
  return new Map(channels.map(channel => [channel.id, channel]))
}

export const describeBoundChannelIds = (channelIds: string[], references: Map<string, BoundChannelReference>): string =>
  channelIds.flatMap(channelId => {
    const reference = references.get(channelId)
    return reference ? [formatQualifiedChannelMarkdownLink(reference)] : []
  }).join(', ') || 'not in any visible channel'
