import type { KnowledgeRoot, KnowledgeRootSpace } from '@nessie/schemas'

export type TransferDestination = {
  spaceId: string
  name: string
  visibility: KnowledgeRootSpace['visibility']
  ownerAgentId: string | null
  projectName: string | null
  canWrite: boolean
  role: 'personal' | 'project' | 'shared'
}

export const destinationsFromRoot = (root: KnowledgeRoot | undefined): TransferDestination[] => {
  if (!root) return []
  const of = (space: KnowledgeRootSpace, role: TransferDestination['role']): TransferDestination => ({
    canWrite: space.canWrite, name: space.name, ownerAgentId: space.ownerAgentId, projectName: space.projectName,
    role, spaceId: space.spaceId, visibility: space.visibility,
  })
  return [of(root.myDocuments, 'personal'), ...root.projects.map((project) => of(project.space, 'project')),
    ...root.agentHomes.map((space) => of(space, 'shared')), ...root.shared.map((space) => of(space, 'shared'))]
}
