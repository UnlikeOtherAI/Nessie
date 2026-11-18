import { useMemo } from 'react'
import { useAuthSession } from './auth-session-context'
import { NAV_ITEMS, type NavigationItem } from '../navigation/nav-items'
import { sectionAnswer, sectionFeatureEnabled } from '../navigation/section-feature-flags'
import { useProjectShortcuts } from '../facades/projects/shortcuts'
import { orderedNavigation } from '../navigation/section-order'

export const useSectionFeatures = () => {
  const { me } = useAuthSession()
  const isSuperAdmin = me?.user.superAdmin === true
  const tables = me?.features?.tables === true
  const order = me?.context.teamId ? me.user.preferences?.navigationSections?.[me.context.teamId] : undefined
  const { projects } = useProjectShortcuts()
  return useMemo(() => ({
    enabled: (section: string | null | undefined) =>
      sectionFeatureEnabled(section, { isSuperAdmin, features: { tables } }),
    answer: (section: string | null | undefined) => sectionAnswer(section, { isSuperAdmin, features: { tables } }),
    items: orderedNavigation<NavigationItem>([
      ...NAV_ITEMS.filter(item => sectionFeatureEnabled(item.id, { isSuperAdmin, features: { tables } })),
      ...projects.map(project => ({
        id: `project:${project.id}` as const, section: 'projects' as const,
        label: project.name, to: `/projects/${project.id}`, icon: NAV_ITEMS.find(item => item.id === 'projects')!.icon,
        project: { avatarAttachmentId: project.avatarAttachmentId, avatarEmoji: project.avatarEmoji },
        isActive: (path: string) => path === `/projects/${project.id}` || path.startsWith(`/projects/${project.id}/`),
      })),
    ], order).map((item, _, all) => item.id === 'projects' ? { ...item,
      isActive: (path: string) => item.isActive(path) && !all.some(shortcut => shortcut.section === 'projects' && shortcut.isActive(path)),
    } : item),
  }), [isSuperAdmin, order, projects, tables])
}
