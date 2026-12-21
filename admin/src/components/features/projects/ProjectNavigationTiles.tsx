import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useChannels } from '../../../facades/channels/hooks'
import { useDashboards } from '../../../facades/dashboards/hooks'
import { useProjectRecentPages } from '../../../facades/knowledge/recent-pages-hooks'
import { useCanModifyProject } from '../../../facades/projects/administration'
import { useProjectMembers } from '../../../facades/projects/hooks'
import { useTasks } from '../../../facades/tasks/hooks'
import { useOverlayLayerCovered } from '../../../navigation/overlay-layer'
import { DashboardPreviewTile } from './DashboardPreviewTile'
import {
  RECENT_PAGE_LIMIT,
  formatRelativeAge,
  isOpenTask,
  projectChannelRows,
} from './project-dashboard-data'
import { projectNavigationTiles, type ProjectNavigationTile } from './project-navigation-tiles'

type ProjectNavigationTilesProps = {
  className?: string
  projectId: string
}

/**
 * The navigation-first band at the top of a project's Overview: one coloured
 * card per place a person can go from here, each saying what is in it, so
 * arriving at a project is an organised visit rather than a wall of read-only
 * summaries.
 *
 * Which doorways, in what order, and what each one says is
 * `project-navigation-tiles.ts` — derived from the same `projectSections` list
 * the sidebar draws, so the two cannot drift. This file is the rendering and the
 * reads behind the counts. People has no section of its own and opens Settings ›
 * People, where the header's Members button goes too.
 *
 * Every read here is one the page already makes — the Work column reads the
 * same tasks, the Documents column the same pages, and the channel list is the
 * shell's own — so the counts cost no extra request.
 */
export const ProjectNavigationTiles = ({ className, projectId }: ProjectNavigationTilesProps) => {
  const { t } = useTranslation('projects')
  const { data: members = [] } = useProjectMembers(projectId)
  const { data: channels = [] } = useChannels()
  const { data: tasks = [] } = useTasks(projectId)
  const { data: pages = [] } = useProjectRecentPages(projectId, RECENT_PAGE_LIMIT)
  const { data: dashboards = [] } = useDashboards(projectId)
  const covered = useOverlayLayerCovered()
  const canManageMembers = useCanModifyProject(projectId)

  const tiles = projectNavigationTiles({
    backlogCount: 0,
    canManageMembers,
    channels: projectChannelRows(channels, projectId),
    dashboards,
    documentsUpdatedAge: formatRelativeAge(pages[0]?.updatedAt, Date.now(), t),
    memberCount: members.length,
    openWorkCount: tasks.filter(isOpenTask).length,
    projectId,
  }, t)

  return (
    <nav aria-label={t('navigation.sections')} className={['project-nav-grid', className ?? ''].join(' ')}>
      {tiles.map((tile) => <Tile active={!covered} key={tile.key} tile={tile} />)}
    </nav>
  )
}

const Tile = ({ active, tile }: { active: boolean; tile: ProjectNavigationTile }) => {
  if (tile.dashboardId && tile.to) {
    return <DashboardPreviewTile active={active} dashboardId={tile.dashboardId} title={tile.label} to={tile.to} />
  }

  const Icon = tile.icon
  const body: ReactNode = (
    <>
      <span aria-hidden="true" className="project-nav-tile-art">
        <Icon className="h-6 w-6" strokeWidth={1.8} />
      </span>
      <span className="project-nav-tile-title">
        {tile.label}
        {tile.meta ? <span className="project-nav-tile-meta">{tile.meta}</span> : null}
      </span>
      <span className="project-nav-tile-blurb">{tile.blurb}</span>
    </>
  )

  if (tile.to) {
    return (
      <Link className="project-nav-tile" data-tone={tile.tone} to={tile.to}>
        {body}
      </Link>
    )
  }
  // Nowhere to go yet — a project with no channels. The tile stays in the grid
  // and says why, rather than vanishing and leaving the reader to wonder where
  // this project's rooms are.
  return (
    <div className="project-nav-tile" data-empty="true" data-tone={tile.tone}>
      {body}
    </div>
  )
}
