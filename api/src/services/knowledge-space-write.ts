import { canWriteSpace, isSpaceInViewerTeam, type KnowledgeProvider, type SpaceViewer } from '@nessie/knowledge'

export const resolveKnowledgeSpaceWrite = async (
  provider: KnowledgeProvider, organizationId: string, spaceId: string, viewer: SpaceViewer,
) => {
  const space = await provider.getSpace(organizationId, spaceId)
  if (!space || !isSpaceInViewerTeam(space, viewer)) return { kind: 'missing' } as const
  if (!canWriteSpace(space, viewer)) return { kind: 'denied' } as const
  return { kind: 'allowed', space } as const
}
