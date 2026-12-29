import type { TFunction } from 'i18next'

import { securityProjectPath } from '../../../components/features/deep-test/deep-test-paths'
import { Icon } from '../../../components/primitives/icons'
import { ProjectAvatar } from '../../../components/shared/ProjectAvatar'
import { sharedProjectRow } from '../../../components/shared/shared-project-row'
import {
  sidebarBranch,
  type SidebarMenuAction,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
  type SidebarMenuChildren,
} from '../../../components/shared/sidebar-menu'
import type { ProjectRecord } from '../../../lib/api-client'
import type { ProjectListId } from './project-section-items'
import { ProjectSectionsBranch } from './ProjectSectionsBranch'
import { projectExpansionId } from './useProjectsMenuExpansion'

export const PROJECT_DIRECTORY_PATH = '/projects/directory'

export type ProjectsMenuInput = {
  /** The raw `?board=` value, or the board a board-settings path names. */
  activeBoardParam: string | null
  /** Work waiting on the reader, by project, shown against Boards. */
  assignedWorkByProjectId: Record<string, number>
  collapsedBoardProjectIds: ReadonlySet<string>
  collapsedDashboardProjectIds: ReadonlySet<string>
  collapsedDocsProjectIds: ReadonlySet<string>
  currentProjectId: string | undefined
  currentSectionId: string
  expandedProjectIds: ReadonlySet<string>
  /** Knowledge waiting on the reader, by project, shown against Docs. */
  knowledgeByProjectId: Record<string, number>
  onArchiveProject?: (projectId: string) => void
  onRestoreProject?: (projectId: string) => void
  onCreateBoard: (projectId: string) => void
  onCreateProject?: () => void
  /** `inside`: the project is the one on screen, so Settings is a tab of it. */
  onOpenProjectSettings: (projectId: string, inside: boolean) => void
  onToggleStar: (type: 'project', id: string) => void
  pathname: string
  /** The size a picture is drawn at: the leading box's own. */
  picture: number
  /** Where a project's row leads: its board on a phone, its overview elsewhere. */
  projectPath: (projectId: string) => string
  projects: readonly ProjectRecord[]
  projectsState: { status: 'ready' } | Exclude<SidebarMenuChildren, { status: 'ready' }>
  /**
   * Security projects (DeepTest), listed with the others. `locked` when the
   * reader's identity is not verified: the row says the project exists and
   * nothing about what it holds.
   */
  securityProjects?: { locked: boolean; projects: ReadonlyArray<{ id: string; name: string }> }
  showBoardSelection: boolean
  starredProjectIds: ReadonlySet<string>
  t: TFunction<'shell'>
  token: string | null
}

/**
 * What the Projects menu holds: Starred, when a project is starred, then the
 * projects themselves under no title — the tab above already says Projects —
 * followed by the directory and New project.
 *
 * Starring promotes a project out of the list rather than copying it: the
 * Channels menu lifts a starred channel or project the same way, and one
 * project drawn twice reads as two projects.
 */
export const buildProjectsMenuModel = (input: ProjectsMenuInput): SidebarMenuModel => {
  const { currentProjectId, currentSectionId, pathname, picture, projects, starredProjectIds, t, token } = input

  const projectRow = (project: ProjectRecord, listId: ProjectListId): SidebarMenuRow => {
    const active = currentProjectId === project.id
    const expanded = input.expandedProjectIds.has(project.id)
    const starred = starredProjectIds.has(project.id)
    const to = input.projectPath(project.id)
    const changeArchive = project.archivedAt ? input.onRestoreProject : input.onArchiveProject
    const items: SidebarMenuAction[] = []
    if (!project.archivedAt) items.push({
      icon: 'settings',
      id: 'settings',
      label: t('overhaul.projectSettings'),
      onPress: () => input.onOpenProjectSettings(project.id, active),
    })
    if (project.viewerCanManageArchive && changeArchive) items.push({
      icon: 'archive',
      id: project.archivedAt ? 'restore' : 'archive',
      label: project.archivedAt ? t('projects.restore') : t('projects.archive'),
      onPress: () => changeArchive(project.id),
    })
    return {
      children: sidebarBranch(ProjectSectionsBranch, {
        activeBoardParam: input.activeBoardParam,
        activeDashboardId: /^\/projects\/[^/]+\/dashboards\/([^/]+)/.exec(pathname)?.[1],
        dashboardsExpanded: !input.collapsedDashboardProjectIds.has(project.id),
        assignedWorkCount: input.assignedWorkByProjectId[project.id] ?? 0,
        boardsExpanded: !input.collapsedBoardProjectIds.has(project.id),
        currentProjectId,
        currentSectionId,
        documentsExpanded: !input.collapsedDocsProjectIds.has(project.id),
        knowledgeCount: input.knowledgeByProjectId[project.id] ?? 0,
        listId,
        onCreateBoard: input.onCreateBoard,
        projectId: project.id,
        showBoardSelection: input.showBoardSelection,
      }),
      childrenDomId: `projects-nav-${listId}-${project.id}-sections`,
      emphasis: 'strong',
      tone: project.archivedAt ? 'quiet' : undefined,
      expansion: {
        id: projectExpansionId(project.id),
        labels: {
          collapse: t('projects.collapseSections', { name: project.name }),
          expand: t('projects.expandSections', { name: project.name }),
        },
        mode: 'toggle',
        startsExpanded: false,
      },
      id: `${listId}:${project.id}`,
      kind: 'row',
      label: project.name,
      ...sharedProjectRow(project.sharedTeams, t('projects.sharedWithOtherTeams')),
      leading: (
        <ProjectAvatar
          avatarAttachmentId={project.avatarAttachmentId}
          avatarEmoji={project.avatarEmoji}
          size={picture}
          token={token}
        />
      ),
      // Archive preserves the project; restoration is the archived row's only mutation.
      menu: items.length === 0 ? undefined : {
        items,
        label: t('projects.actionsFor', { name: project.name }),
      },
      prewarm: to,
      // While one of its sections is on screen under it, the project is the
      // softer parent; on its overview, or closed, it is the row itself.
      selection: active
        ? (expanded && currentSectionId !== 'overview' ? 'ancestor' : 'current')
        : undefined,
      star: project.archivedAt ? undefined : {
        label: t(starred ? 'sidebar.unstar' : 'sidebar.star', { name: project.name }),
        onToggle: () => input.onToggleStar('project', project.id),
        starred,
      },
      to,
    }
  }

  // A security project always carries the warning triangle where a project's picture goes.
  const securityRow = (project: { id: string; name: string }): SidebarMenuRow => {
    const to = securityProjectPath(project.id)
    return {
      emphasis: 'strong',
      id: `security:${project.id}`,
      kind: 'row',
      label: project.name,
      leading: <ProjectAvatar security size={picture} token={null} />,
      selection: pathname === to || pathname.startsWith(`${to}/`) ? 'current' : undefined,
      testId: `security-project-${project.id}`,
      to,
      ...(input.securityProjects?.locked
        ? { trailing: <Icon className="text-[color:var(--tx3)]" name="lock" size="sm" /> } : {}),
    }
  }
  const securityRows = (input.securityProjects?.projects ?? []).map(securityRow)

  const activeProjects = projects.filter((project) => !project.archivedAt)
  const archivedProjects = projects.filter((project) => project.archivedAt)
  const starredProjects = activeProjects.filter((project) => starredProjectIds.has(project.id))
  const unstarredProjects = activeProjects.filter((project) => !starredProjectIds.has(project.id))

  const listed: SidebarMenuItem[] = [
    ...(projects.length === 0 && securityRows.length === 0 && input.projectsState.status === 'ready'
      ? [{ id: 'empty', kind: 'note' as const, text: t('projects.empty'), tone: 'quiet' as const }]
      // Empty when every project is starred — they are all in Starred above,
      // so there is nothing left to say here.
      : unstarredProjects.map((project) => projectRow(project, 'projects'))),
    ...securityRows,
    // The list above is only the projects this person can open. The directory
    // is where they find the rest — each one's name, description and members
    // — and so whom to ask to be added.
    {
      id: 'directory',
      kind: 'row',
      label: t('projects.browseAll'),
      leading: { icon: 'folder' as const },
      selection: pathname === PROJECT_DIRECTORY_PATH ? 'current' : undefined,
      to: PROJECT_DIRECTORY_PATH,
      tone: 'quiet',
    },
    ...(input.onCreateProject ? [{
      id: 'new-project',
      kind: 'row' as const,
      label: t('projects.newProject'),
      leading: { icon: 'plus' as const },
      onSelect: () => input.onCreateProject?.(),
      tone: 'quiet' as const,
    }] : []),
  ]

  const groups: SidebarMenuGroup[] = [
    ...(starredProjects.length === 0 ? [] : [{
      domId: 'projects-nav-starred',
      header: { icon: 'star' as const, label: t('sidebar.starred') },
      id: 'starred',
      starActions: 'menu' as const,
      items: {
        items: starredProjects.map((project) => projectRow(project, 'starred')),
        status: 'ready' as const,
      },
    }]),
    {
      domId: 'projects-nav-projects',
      id: 'projects',
      items: { ...input.projectsState, items: listed },
    },
    {
      id: 'archived-projects',
      header: { label: t('projects.archived'), startsCollapsed: true },
      items: { status: 'ready', items: archivedProjects.map((project) => projectRow(project, 'projects')) },
    },
  ]

  return { frame: 'aside', groups, id: 'projects', label: t('navigation.projects') }
}
