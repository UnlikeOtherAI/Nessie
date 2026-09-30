import type { PrismaClient } from '@prisma/client'
import type { RememberSourceContent } from './remember-sources.js'
import type { PrivateConversationSource } from './disclosure-sources.js'

/** External processing requires immutable provenance, not merely permission to read an app screen. */
export const mayProcessRememberSource = async (
  prisma: PrismaClient,
  content: RememberSourceContent & { disclosureSources?: readonly PrivateConversationSource[] },
  viewer: { userId: string; organizationId: string; teamId: string },
): Promise<boolean> => {
  if (content.teamId !== viewer.teamId) return false
  if (content.disclosureSources?.some(source => source.sourceAuthorUserId !== viewer.userId)) return false
  const privateOwned = async (channelId: string) => {
    const channel = await prisma.channel.findFirst({
      where: { id: channelId, organizationId: viewer.organizationId, teamId: viewer.teamId },
      select: { visibility: true, teamId: true, members: { select: { userId: true } } },
    })
    return Boolean(channel && channel.teamId === viewer.teamId && (channel.visibility === 'public'
      || channel.members.length === 1 && channel.members[0]!.userId === viewer.userId))
  }
  for (const scope of content.basis) {
    if (scope.scopeType === 'organization' && scope.scopeId === viewer.organizationId) continue
    if (scope.scopeType === 'team' && scope.scopeId === viewer.teamId) continue
    if (scope.scopeType === 'user' && scope.scopeId === viewer.userId) continue
    if (scope.scopeType === 'channel' && await privateOwned(scope.scopeId)) continue
    return false
  }
  if (content.publicChannel) return true
  if (content.humanAuthorId !== null) return content.humanAuthorId === viewer.userId
  // Missing provenance is not consent. A derived own-browser source can pass
  // only after its loader supplies the complete immutable private lineage.
  return content.disclosureSources !== undefined && await privateOwned(content.channelId)
}
