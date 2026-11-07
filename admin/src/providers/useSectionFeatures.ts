import { useMemo } from 'react'
import { useAuthSession } from './auth-session-context'
import { NAV_ITEMS, type NavigationItem } from '../navigation/nav-items'
import { sectionFeatureEnabled } from '../navigation/section-feature-flags'
import { useProjects } from '../facades/projects/hooks'
import { orderedNavigation } from '../navigation/section-order'

export const useSectionFeatures = () => {
  const { me } = useAuthSession()
  const isSuperAdmin = me?.user.superAdmin === true
  const order = me?.context.teamId ? me.user.preferences?.navigationSections?.[me.context.teamId] : undefined
  const { data: projects } = useProjects(Boolean(order?.some(id => id.startsWith('project:'))))
  return useMemo(() => ({
    enabled: (section: string | null | undefined) => sectionFeatureEnabled(section, isSuperAdmin),
    items: orderedNavigation<NavigationItem>([
      ...NAV_ITEMS.filter(item => sectionFeatureEnabled(item.id, isSuperAdmin)),
      ...(projects ?? []).filter(project => !project.archivedAt && order?.includes(`project:${project.id}`)).map(project => ({
        id: `project:${project.id}` as const, section: 'projects' as const,
        label: project.name, to: `/projects/${project.id}`, icon: NAV_ITEMS.find(item => item.id === 'projects')!.icon,
        project: { avatarAttachmentId: project.avatarAttachmentId, avatarEmoji: project.avatarEmoji },
        isActive: (path: string) => path === `/projects/${project.id}` || path.startsWith(`/projects/${project.id}/`),
      })),
    ], order).map((item, _, all) => item.id === 'projects' ? { ...item,
      isActive: (path: string) => item.isActive(path) && !all.some(shortcut => shortcut.section === 'projects' && shortcut.isActive(path)),
    } : item),
  }), [isSuperAdmin, order, projects])
}
