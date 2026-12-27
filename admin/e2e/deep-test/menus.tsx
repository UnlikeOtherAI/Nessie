import { useTranslation } from 'react-i18next'

import { buildDevMenuModel } from '../../src/components/features/dev/buildDevMenuModel'
import { openFindingCount, type SecurityProject } from '../../src/lib/deep-test-model'
import { Icon, type IconName } from '../../src/components/primitives/icons'
import { ProjectAvatar } from '../../src/components/shared/ProjectAvatar'
import {
  nothingFolds, SidebarMenu, type SidebarMenuItem, type SidebarMenuRow,
} from '../../src/components/shared/sidebar-menu'

/** A security project's Security section, once it is a project like any other. */
export const securityPath = (projectId: string): string => `/projects/${projectId}/security`

/** Dev's own menu, with no tickets or sessions in it. */
export const DevMenu = ({ pathname }: { pathname: string }) => {
  const { t } = useTranslation('dev')
  return (
    <SidebarMenu expansion={nothingFolds}
      model={buildDevMenuModel({ currentPath: pathname, t, work: { items: [], status: 'ready' }, workPath: '/dev' })} />
  )
}

const ORDINARY = [
  { emoji: '🌐', id: 'website', name: 'Website relaunch' },
  { emoji: '📱', id: 'mobile-app', name: 'Mobile app' },
]

const SECTIONS: ReadonlyArray<{ icon: IconName; id: string; label: 'architecture' | 'boards' | 'dashboards' | 'docs' | 'overview' | 'settings' }> = [
  { icon: 'gauge', id: '', label: 'overview' },
  { icon: 'columns', id: 'board', label: 'boards' },
  { icon: 'book', id: 'docs', label: 'docs' },
  { icon: 'pieChart', id: 'dashboards', label: 'dashboards' },
  { icon: 'ruler', id: 'architecture', label: 'architecture' },
  { icon: 'settings', id: 'settings', label: 'settings' },
]

/**
 * The Projects menu as it reads with security projects in it: they sit among
 * the others, each with the warning triangle where a project's picture goes.
 * An open one lists its sections with Security second; for somebody whose
 * identity is not verified it lists none and carries a lock.
 */
export const ProjectsMenu = ({ locked, pathname, projects }: {
  locked: boolean
  pathname: string
  projects: readonly SecurityProject[]
}) => {
  const { t } = useTranslation('shell')
  const { t: deepTest } = useTranslation('deepTest')
  const currentId = /^\/projects\/([^/]+)/.exec(pathname)?.[1]
  const ordinarySections = (projectId: string) => SECTIONS.map((section): SidebarMenuRow => {
    const base = `/projects/${projectId}`
    const to = section.id ? `${base}/${section.id}` : base
    return {
      id: `${projectId}:${section.label}`, kind: 'row', label: t(`projectSections.${section.label}`),
      leading: { icon: section.icon }, selection: pathname === to ? 'current' : undefined, to,
    }
  })
  const sectionRows = (project: SecurityProject): SidebarMenuItem[] => {
    const open = openFindingCount(project)
    const security: SidebarMenuRow = {
      id: `${project.id}:security`, kind: 'row', label: deepTest('nav.security'), leading: { icon: 'shieldAlert' },
      selection: pathname.startsWith(securityPath(project.id)) ? 'current' : undefined, testId: `project-${project.id}-security`,
      to: securityPath(project.id),
      ...(open > 0 ? { count: { label: deepTest('projects.open'), text: String(open) } } : {}),
    }
    // A security project's architecture is reviewed with its security, on the one Security page.
    const rows = ordinarySections(project.id).filter((row) => row.id !== `${project.id}:architecture`)
    return [rows[0]!, security, ...rows.slice(1)]
  }
  const securityRow = (project: SecurityProject): SidebarMenuRow => {
    const current = currentId === project.id
    return {
      emphasis: 'strong', id: `projects:${project.id}`, kind: 'row', label: project.name,
      leading: <ProjectAvatar security size={20} token={null} />,
      selection: current ? (locked ? 'current' : 'ancestor') : undefined,
      testId: `project-${project.id}`, to: securityPath(project.id),
      ...(locked ? { trailing: <Icon className="text-[color:var(--tx3)]" name="lock" size="sm" /> } : {}),
      ...(current && !locked ? {
        children: { items: sectionRows(project), status: 'ready' as const },
        expansion: { expanded: true, mode: 'controlled' as const },
      } : {}),
    }
  }
  const ordinaryRow = (project: (typeof ORDINARY)[number]): SidebarMenuRow => ({
    emphasis: 'strong', id: `projects:${project.id}`, kind: 'row', label: project.name,
    leading: <ProjectAvatar avatarEmoji={project.emoji} size={20} token={null} />,
    selection: currentId === project.id ? 'ancestor' : undefined, to: `/projects/${project.id}`,
    ...(currentId === project.id ? {
      children: { items: ordinarySections(project.id), status: 'ready' as const },
      expansion: { expanded: true, mode: 'controlled' as const },
    } : {}),
  })
  const [first, ...others] = projects
  return (
    <SidebarMenu expansion={nothingFolds} model={{
      frame: 'aside',
      groups: [{
        id: 'projects',
        items: {
          items: [
            ordinaryRow(ORDINARY[0]!),
            ...(first ? [securityRow(first)] : []),
            ordinaryRow(ORDINARY[1]!),
            ...others.map(securityRow),
          ],
          status: 'ready',
        },
      }],
      id: 'projects',
      label: t('navigation.projects'),
    }} />
  )
}
