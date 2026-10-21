import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { agentDocumentsSpaceDisplayName } from './agent-space-name'
import { finderText } from './finder-text'
import type { FinderFolderLevel } from './FinderFolderColumn'

/** The folder columns that belong to the selected space and its open path. */
export const finderFolderLevels = (input: {
  ownerAgentId?: string | null
  pathPages: KnowledgePageRecord[]
  spaceDisplayName?: string
  spaceId: string | null
  spaceName?: string
  virtualKind: 'latest' | 'shared-with-me' | null
}): FinderFolderLevel[] => {
  if (!input.spaceId || input.virtualKind) return []
  const spaceName = input.spaceDisplayName ?? input.spaceName ?? finderText('documents', 'Documents')
  return [
    {
      depth: 0,
      key: `space:${input.spaceId}`,
      parentPageId: null,
      title: input.ownerAgentId ? agentDocumentsSpaceDisplayName(spaceName) : spaceName,
    },
    ...input.pathPages.map((folder, index) => ({
      depth: index + 1,
      key: `folder:${folder.id}`,
      parentPageId: folder.id,
      title: folder.title,
    })),
  ]
}
