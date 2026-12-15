import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useDashboard } from '../../../facades/dashboards/hooks'
import { prewarmRowHandlers, usePrewarm } from '../../../navigation/prewarm'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { ScaledDashboard } from '../dashboards/ScaledDashboard'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { QueryState } from '../../shared/QueryState'

/**
 * A dashboard as a tile: the live thing, scaled, with its name captioned
 * underneath. It is its own component because it reads the dashboard's widgets
 * — the grid's list read carries titles only — and a hook cannot be called
 * from inside a `map`.
 *
 * It takes its height from the grid row rather than measuring its own content,
 * so a dashboard never stretches the fixed doorways beside it; `styles.css`
 * gives the frame a floor so a row of nothing but dashboards still has a
 * readable one.
 */
export const DashboardPreviewTile = ({ dashboardId, title, to }: {
  dashboardId: string
  title: string
  to: string
}) => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const prewarm = usePrewarm()
  const query = useDashboard(dashboardId)
  const dashboard = query.data
  const frameRef = useRef<HTMLDivElement | null>(null)

  // The rectangle the full-screen dashboard grows out of, handed over in
  // `location.state` — the framework's own channel for a navigation's
  // context. The navigation itself is the ordinary one; this only tells the
  // arriving screen where it came from.
  const open = () => {
    if (!to) return
    const rect = frameRef.current?.getBoundingClientRect()
    void navigate(to, {
      state: rect
        ? {
          expandFrom: {
            height: rect.height,
            left: rect.left,
            top: rect.top,
            width: rect.width,
          },
        }
        : undefined,
    })
  }

  return (
    <div
      className="project-nav-tile"
      data-dashboard="true"
      data-tone="insight"
      ref={frameRef}
      {...prewarmRowHandlers(prewarm, to)}
    >
      {dashboard ? (
        <ScaledDashboard
          ariaLabel={t('navigation.openNamed', { label: title })}
          dashboard={dashboard}
          fill
          onOpen={open}
        />
      ) : query.isError ? (
        <QueryState className="scaled-dashboard p-4" errorLabel={t('dashboardDetail.loadError')}
          loadingLabel={t('dashboardDetail.loading')} query={query}>
          {() => null}
        </QueryState>
      ) : (
        <SkeletonBlock className="scaled-dashboard rounded-none" />
      )}
      <button className="project-nav-tile-caption text-left" onClick={open} type="button">
        <span className="project-nav-tile-title">{title}</span>
      </button>
    </div>
  )
}
