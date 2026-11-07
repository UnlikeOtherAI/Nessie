import { ProjectAvatar } from '../../components/shared/ProjectAvatar'
import { useSectionFeatures } from '../../navigation/useSectionFeatures'
import { useProjectShortcuts } from '../../facades/projects/shortcuts'
import { useNavLabel } from '../../navigation/useNavLabel'
import type { NavItem, NavSectionId } from '../../navigation/nav-items'

export type MainNavigationItem = Omit<NavItem, 'id'> & { id: string; sectionId: NavSectionId | null }

/** One ordered list for the rail, browser tabs and native phone overflow. */
export const useMainNavigation = (): MainNavigationItem[] => {
  const { items } = useSectionFeatures()
  const label = useNavLabel()
  const { projects, token } = useProjectShortcuts()
  const shortcuts: MainNavigationItem[] = projects.map(project => {
    const to = `/projects/${project.id}`
    return {
      id: `project:${project.id}`, sectionId: null, label: project.name, to,
      isActive: pathname => pathname === to || pathname.startsWith(`${to}/`),
      icon: () => <ProjectAvatar avatarAttachmentId={project.avatarAttachmentId}
        avatarEmoji={project.avatarEmoji} size={24} token={token} />,
    }
  })
  const sections = items.map(item => ({ ...item, sectionId: item.id, label: label(item.id),
    isActive: (path: string) => item.isActive(path) && !shortcuts.some(shortcut => shortcut.isActive(path)),
  }))
  return [...sections.slice(0, 2), ...shortcuts, ...sections.slice(2)]
}
