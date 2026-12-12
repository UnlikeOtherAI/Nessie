import type { KnowledgeRoot, KnowledgeRootSpace } from '@nessie/schemas'

export type TransferDestination = {
  spaceId: string
  name: string
  visibility: KnowledgeRootSpace['visibility']
  ownerAgentId: string | null
  projectName: string | null
  /** A project's own picture, drawn as the Documents menu draws it. */
  projectAvatarAttachmentId?: string | null
  projectAvatarEmoji?: string | null
  canWrite: boolean
  role: 'personal' | 'project' | 'shared'
}

/** The Documents menu's sections, in its order; an agent's home is a shared space with an owner agent. */
export type DestinationSection = 'personal' | 'projects' | 'agents' | 'spaces'

export const destinationSection = (destination: Pick<TransferDestination, 'ownerAgentId' | 'role'>): DestinationSection =>
  destination.role === 'personal' ? 'personal'
    : destination.role === 'project' ? 'projects'
      : destination.ownerAgentId ? 'agents' : 'spaces'

export const destinationsFromRoot = (root: KnowledgeRoot | undefined): TransferDestination[] => {
  if (!root) return []
  const of = (space: KnowledgeRootSpace, role: TransferDestination['role']): TransferDestination => ({
    canWrite: space.canWrite, name: space.name, ownerAgentId: space.ownerAgentId,
    projectAvatarAttachmentId: space.projectAvatarAttachmentId ?? null,
    projectAvatarEmoji: space.projectAvatarEmoji ?? null, projectName: space.projectName,
    role, spaceId: space.spaceId, visibility: space.visibility,
  })
  return [of(root.myDocuments, 'personal'), ...root.projects.map((project) => of(project.space, 'project')),
    ...root.agentHomes.map((space) => of(space, 'shared')), ...root.shared.map((space) => of(space, 'shared'))]
}
