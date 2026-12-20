import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useCallback, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useDeepTestProjects } from '../../facades/deeptest/hooks'
import { useProjectDocumentsMenu } from '../../components/shared/project-documents-menu'
import { SidebarMenu } from '../../components/shared/sidebar-menu'
import { useAttentionSummary } from '../../facades/alerts/hooks'
import { useProjectBoards, type BoardRecord } from '../../facades/boards/hooks'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { Notice } from '../../components/primitives/Notice'
import { useSetProjectArchived, useProjects } from '../../facades/projects/hooks'
import { isReactNativeWebView } from '../../lib/native-shell'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { projectSectionIdFromPathname, projectSettingsPath } from '../../navigation/project-sections'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { buildProjectsMenuModel } from './projects-menu/buildProjectsMenuModel'
import { useProjectsMenuExpansion } from './projects-menu/useProjectsMenuExpansion'
import { ProjectsNavDialogs } from './ProjectsNavDialogs'
import type { StarredItem } from './types'

type ProjectsSidebarNavProps = {
  onToggleStar: (type: StarredItem['type'], id: string) => void
  pathname: string
  starredCollapsed: boolean
  starredProjectIds: Set<string>
  toggleStarredCollapsed: () => void
}

/** The project a projects-section pathname is standing in, if any. A security project's address names none. */
const currentProjectIdFromPathname = (pathname: string): string | undefined =>
  /^\/projects\/(?!security\/)([^/?#]+)/.exec(pathname)?.[1]

/**
 * The Projects menu: what the section knows, handed to the one sidebar menu
 * as a model. What the menu holds is `buildProjectsMenuModel`'s, what is open
 * is `useProjectsMenuExpansion`'s, and the two dialogs the menu opens — a new
 * project, a new board — stand beside it.
 */
export const ProjectsSidebarNav = ({
  onToggleStar,
  pathname,
  starredCollapsed,
  starredProjectIds,
  toggleStarredCollapsed,
}: ProjectsSidebarNavProps) => {
  const { t } = useTranslation('shell')
  const { t: tProjects } = useTranslation('projects')
  const { t: tCommon } = useTranslation('common')
  const navigate = useOpenRoute()
  const { search } = useLocation()
  const { me, token } = useAuthSession()
  const guest = me?.context.standing === 'guest'
  const boardSettingsMatch = /^\/projects\/[^/]+\/boards\/([^/]+)\/settings$/.exec(pathname)
  const boardWorkMatch = /^\/projects\/[^/]+\/board$/.test(pathname)
  const phoneLayout = usePhoneLayout()
  const projectsQuery = useProjects()
  const { data: projects = [] } = projectsQuery
  const { data: attention } = useAttentionSummary()

  // Live security projects for the active team (locked until the viewer completes UOA KYC).
  const deepTestQuery = useDeepTestProjects(!guest)
  const deepTestData = deepTestQuery.data
  const sidebarSecurityProjects = deepTestData
    ? {
        locked: deepTestData.locked,
        projects: deepTestData.locked
          ? deepTestData.waiting.map((item) => ({ id: item.id, name: item.name }))
          : deepTestData.projects.map((item) => ({ id: item.id, name: item.name })),
      }
    : undefined

  const archiveProject = useSetProjectArchived()
  const [archiveTarget, setArchiveTarget] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [boardCreateProjectId, setBoardCreateProjectId] = useState<string | null>(null)
  const currentProjectId = currentProjectIdFromPathname(pathname)
  const {
    collapsedBoardProjectIds,
    collapsedDashboardProjectIds,
    collapsedDocsProjectIds,
    controller,
    expandBoards,
    expandedProjectIds,
  } = useProjectsMenuExpansion({
    currentProjectId,
    documents: useProjectDocumentsMenu(currentProjectId),
    projects,
    starredCollapsed,
    toggleStarredCollapsed,
  })

  // Already cached: the row that offers "New board" is inside an expanded
  // project, and expanding one is what reads its boards.
  const { data: boardCreateBoards = [] } = useProjectBoards(boardCreateProjectId ?? undefined)

  const handleBoardCreated = (board: BoardRecord) => {
    if (!boardCreateProjectId) return
    // Open the list if it was closed, then land on the board itself — the
    // place a person made it for. Its settings stay one press away in the
    // board's Configure menu, so creating is not a detour through them.
    expandBoards(boardCreateProjectId)
    const boardQuery = board.isDefault ? '' : `?board=${encodeURIComponent(board.id)}`
    void navigate(`/projects/${boardCreateProjectId}/board${boardQuery}`, {
      replace: currentProjectId === boardCreateProjectId,
    })
  }

  // Settings is a section of the project: from inside the project it is a
  // tab switch and replaces, from anywhere else it is a real push.
  const openProjectSettings = useCallback((projectId: string, inside: boolean) => {
    void navigate(projectSettingsPath(projectId), { replace: inside })
  }, [navigate])

  const model = buildProjectsMenuModel({
    activeBoardParam: boardSettingsMatch?.[1] ?? new URLSearchParams(search).get('board'),
    assignedWorkByProjectId: attention?.assignedWork.projects ?? {},
    collapsedBoardProjectIds,
    collapsedDashboardProjectIds,
    collapsedDocsProjectIds,
    currentProjectId,
    currentSectionId: projectSectionIdFromPathname(pathname),
    expandedProjectIds,
    knowledgeByProjectId: attention?.knowledge.projects ?? {},
    onCreateBoard: setBoardCreateProjectId,
    onCreateProject: guest ? undefined : () => setCreateOpen(true),
    onArchiveProject: (projectId) => { archiveProject.reset(); setArchiveTarget(projectId) },
    onRestoreProject: (projectId) => archiveProject.mutate({ projectId, archived: false }),
    onOpenProjectSettings: openProjectSettings,
    onToggleStar,
    pathname,
    // A picture fills the box the menu keeps for it: 20px, 22px under a finger.
    picture: isReactNativeWebView() ? 22 : 20,
    projectPath: (projectId) =>
      (phoneLayout ? `/projects/${projectId}/board` : `/projects/${projectId}`),
    projects,
    projectsState: projects.length > 0 || projectsQuery.isSuccess ? { status: 'ready' }
      : projectsQuery.isError ? { status: 'error', message: tProjects('directory.error'),
        onRetry: () => { void projectsQuery.refetch() }, retryLabel: tCommon('retry') }
        : { status: 'loading', label: tProjects('directory.loading') },
    securityProjects: guest ? undefined : sidebarSecurityProjects,
    showBoardSelection: Boolean(boardSettingsMatch || boardWorkMatch),
    starredProjectIds,
    t,
    token,
  })

  return (
    <>
      {archiveProject.isError && archiveTarget === null ?
        <Notice role="alert" tone="danger">{t('projects.archiveError')}</Notice> : null}
      <SidebarMenu expansion={controller} model={model} />
      <ConfirmDialog
        body={<><p>{t('projects.archiveBody')}</p>{archiveProject.isError ?
          <Notice role="alert" tone="danger">{t('projects.archiveError')}</Notice> : null}</>}
        cancelLabel={tCommon('cancel')}
        confirmLabel={t('projects.archive')}
        onCancel={() => { setArchiveTarget(null); archiveProject.reset() }}
        onConfirm={() => { if (archiveTarget) archiveProject.mutate({ projectId: archiveTarget, archived: true },
          { onSuccess: () => setArchiveTarget(null) }) }}
        open={archiveTarget !== null}
        pending={archiveProject.isPending}
        title={t('projects.archiveTitle', { name: projects.find((project) => project.id === archiveTarget)?.name })}
      />
      <ProjectsNavDialogs
        boardCreateBoards={boardCreateBoards}
        boardCreateProjectId={boardCreateProjectId}
        createOpen={createOpen}
        onBoardCreated={handleBoardCreated}
        onCloseBoardCreate={() => setBoardCreateProjectId(null)}
        onCloseCreate={() => setCreateOpen(false)}
      />
    </>
  )
}
