import { ProjectAvatar } from '../../components/shared/ProjectAvatar'
import { useSectionFeatures } from '../../providers/useSectionFeatures'
import { useProjectShortcuts } from '../../facades/projects/shortcuts'

/** Decorate the resolved navigation without changing its order or destinations. */
export const useMainNavigation = () => {
  const { items } = useSectionFeatures()
  const { projects, token } = useProjectShortcuts()
  return items.map(item => {
    const project = projects.find(project => item.id === `project:${project.id}`)
    return project ? { ...item, icon: () => <ProjectAvatar avatarAttachmentId={project.avatarAttachmentId}
      avatarEmoji={project.avatarEmoji} size={24} token={token} /> } : item
  })
}
