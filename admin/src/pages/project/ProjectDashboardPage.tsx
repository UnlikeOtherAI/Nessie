import { useProjects } from '../../facades/projects/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useRedirect } from '../../navigation/redirect'
/**
 * `/projects/:projectId/dashboards/:dashboardId` — one dashboard, full screen.
 *
 * Reached from the project's own Dashboards list and from the live tile on its
 * Overview, so its Back returns to whichever of the two the reader actually
 * came from (`parent: 'origin'` in the surface registry), and falls back to
 * the project's Dashboards list on a cold deep link.
 *
 * View is the default and is chrome-free. Edit adds the grid affordances,
 * and the arrangement saves at the end of each drag or resize with `If-Match`
 * (`useDashboardLayoutAutosave`): the server keeps one `DashboardVersion` per
 * sitting, so every rearrangement stays recoverable and attributable without
 * a row per drag. Done only leaves edit mode, which seals that version; a
 * save somebody else beat reloads the dashboard and the status line says so
 * (docs/dashboard-designer.md → "Live edits").
 */


import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { DashboardWidgetKind } from '@nessie/schemas'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { Skeleton } from '../../components/primitives/Skeleton'
import { DashboardCanvas } from '../../components/features/dashboards/DashboardCanvas'
import { useDashboard, useDeleteDashboard, useRenameDashboard } from '../../facades/dashboards/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useToasts } from '../../providers/ToastProvider'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { LOCAL_BACK_PRIORITY } from '../../navigation/LocalBackContext'
import { dashboardKeys } from '../../facades/dashboards/keys'
import { NestedStage } from '../../navigation/NestedStage'
import { runExpandTransition, type ExpandRect } from '../../navigation/motion'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useReducedMotion } from '../../navigation/reduced-motion'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { WorkspaceDrawer } from '../../components/shared/WorkspaceDrawer'
import { useDashboardRealtime } from '../../providers/DashboardRealtimeProvider'
import { useDashboardChanges } from '../../components/features/dashboards/useDashboardChanges'
import { useDashboardLayoutAutosave } from '../../components/features/dashboards/useDashboardLayoutAutosave'
import { SaveStatus } from '../../components/shared/SaveStatus'

const DashboardVersionsPanel = lazyDoorway(
  () => import('../../components/features/dashboards/DashboardVersionsPanel')
    .then((module) => module.DashboardVersionsPanel),
)
const AddWidgetPanel = lazyDoorway(
  () => import('../../components/features/dashboards/AddWidgetPanel')
    .then((module) => module.AddWidgetPanel),
)
const DashboardConversation = lazyDoorway(
  () => import('../../components/features/dashboards/DashboardConversation')
    .then((module) => module.DashboardConversation),
)

/**
 * The tile a person tapped on the project's Overview, in viewport
 * coordinates. Present only on that navigation; a cold link, a Back or the
 * Dashboards list all arrive without one and the screen simply appears.
 */
const expandRectFrom = (state: unknown): ExpandRect | null => {
  const candidate = (state as { expandFrom?: unknown } | null)?.expandFrom
  if (!candidate || typeof candidate !== 'object') return null
  const rect = candidate as Record<string, unknown>
  const numbers = ['top', 'left', 'width', 'height'] as const
  if (!numbers.every((key) => typeof rect[key] === 'number')) return null
  return {
    height: rect.height as number,
    left: rect.left as number,
    top: rect.top as number,
    width: rect.width as number,
  }
}

export const ProjectDashboardPage = () => {
  const { t } = useTranslation('projects')
  const { t: dashboardText } = useTranslation('dashboards')
  const { t: common } = useTranslation('common')
  const { projectId, dashboardId } = useParams<{ projectId: string; dashboardId: string }>()
  const location = useLocation()
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const navigation = usePhoneNavigation()
  const dashboardPath = `/projects/${projectId}/dashboards/${dashboardId}`
  const { data: projects = [] } = useProjects()
  const archived = Boolean(projects.find((project) => project.id === projectId)?.archivedAt)
  const designerOpen = !archived && location.pathname.startsWith(`${dashboardPath}/designer`)
  const closeDesigner = () => navigation ? navigation.performRouteBack() : navigate(dashboardPath, { replace: true })
  const navigationLayout = useNavigationLayout()
  const reducedMotion = useReducedMotion()
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const expandFrom = expandRectFrom(location.state)

  // Grow out of the tile that opened this. Only on `split`: on `single` the
  // stack already slides the push, and a second animation over it would be
  // the "second way to move a screen" the navigation rulebook forbids.
  // `useLayoutEffect` so the first painted frame is already the small pose —
  // in a passive effect the page flashes at full size first.
  useLayoutEffect(() => {
    if (!expandFrom) return undefined
    const consumeRectangle = () => {
      const nextState = { ...location.state }
      delete nextState.expandFrom
      redirect(`${location.pathname}${location.search}${location.hash}`, { state: nextState })
    }
    if (navigationLayout !== 'split') {
      // The stack owns phone motion. Spend the unused tile rectangle after
      // settlement so reload or rotation cannot replay it as a desktop zoom.
      consumeRectangle()
      return undefined
    }
    const run = runExpandTransition({
      element: surfaceRef.current,
      from: expandFrom,
      reducedMotion,
    })
    // Spend the rectangle, but only once the growth has landed. Chrome
    // restores a history entry's state on reload, so without this a reload
    // would zoom the dashboard out of a tile that is not on screen. The
    // replace changes `location.key`, which re-runs this effect — with no
    // rectangle left to find, so it stops there. Doing it immediately instead
    // cancelled the animation through this effect's own cleanup, one frame
    // after starting it.
    let alive = true
    void run.finished.then(() => {
      if (alive) consumeRectangle()
    })
    return () => {
      alive = false
      run.cancel()
    }
    // The rectangle is this navigation's, so the run is keyed to the entry
    // rather than to a value that changes as the dashboard loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key])
  const dashboardQuery = useDashboard(dashboardId)
  useDashboardRealtime(dashboardId)
  const { data: dashboard, isLoading } = dashboardQuery
  const arrangement = useDashboardLayoutAutosave(dashboard)
  const canEdit = !archived && dashboard?.viewerCanEdit === true
  const editing = arrangement.editing && canEdit
  const deletion = useDeleteDashboard()
  const renameDashboard = useRenameDashboard(dashboardId ?? '')
  const { pushToast } = useToasts()
  const [deleteOpen, setDeleteOpen] = useState(false)
  const queryClient = useQueryClient()

  const [followChanges, setFollowChanges] = useState(true)
  const changes = useDashboardChanges(dashboardQuery.data, followChanges && !editing)
  const [showVersions, setShowVersions] = useState(false)
  const [showAddWidget, setShowAddWidget] = useState(false)

  const widgetKinds = useMemo(() => {
    const map = new Map<string, DashboardWidgetKind>()
    for (const widget of dashboard?.widgets ?? []) {
      map.set(widget.id, widget.kind as DashboardWidgetKind)
    }
    return map
  }, [dashboard])

  const layout = arrangement.layout ?? { lg: [], md: [], sm: [] }

  // Both waiting states render under the same header, so a phone keeps its
  // Back while a dashboard loads or turns out not to exist. A dashboard is a
  // grid of cards, so its first load shows one rather than the word Loading.
  if (isLoading || dashboardQuery.isError || !dashboard || dashboard.id !== dashboardId) {
    return (
      <div
        className="flex h-full min-h-0 flex-col"
        data-testid="dashboard-detail"
        ref={surfaceRef}
      >
        <ScreenHeader title={t('dashboardDetail.title')} />
        {isLoading ? (
          <Skeleton className="p-6" count={6} variant="board" />
        ) : (
          <QueryState
            emptyLabel={t('dashboardDetail.unavailable')}
            errorLabel={t('dashboardDetail.loadError')}
            isEmpty
            loadingLabel={t('dashboardDetail.loading')}
            query={dashboardQuery}
          >
            {() => null}
          </QueryState>
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0" data-testid="dashboard-detail" ref={surfaceRef}>
      <WorkspaceDrawer open={designerOpen} onClose={closeDesigner} title={dashboardText('designer.title')}
        drawer={designerOpen ? <DashboardConversation dashboardId={dashboard.id} onClose={closeDesigner} /> : null}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The description line is the header's subtitle slot; History,
            Add widget and Edit/Done are its measured actions. */}
        <ScreenHeader
          actions={[
            {
              disabled: archived,
              id: 'dashboard-designer',
              label: dashboardText('designer.title'),
              selected: designerOpen,
              onSelect: () => designerOpen ? closeDesigner() : navigate(`${dashboardPath}/designer`),
              primary: !editing,
              priority: 110,
            },
            {
              id: 'dashboard-follow-changes',
              label: dashboardText('designer.follow'),
              selected: followChanges,
              onSelect: () => setFollowChanges((follow) => !follow),
              priority: 20,
            },
            {
              id: 'dashboard-history',
              label: t('dashboardDetail.history'),
              onSelect: () => setShowVersions((open) => !open),
              priority: 30,
            },
            ...(editing ? [{
              // The plus is the icon slot's job: a label that draws its own
              // mark reads as a typo now that the action is a real button.
              icon: 'plus' as const,
              id: 'dashboard-add-widget',
              label: t('dashboardDetail.addWidget'),
              onSelect: () => setShowAddWidget(true),
              priority: 60,
            }] : []),
            ...(editing && dashboard.viewerCanDelete ? [{
              id: 'dashboard-delete', label: dashboardText('delete.action'), tone: 'danger' as const,
              onSelect: () => { deletion.reset(); setDeleteOpen(true) }, priority: 10,
            }] : []),
            ...(editing ? [{
              id: 'dashboard-done',
              label: t('dashboardDetail.done'),
              onSelect: arrangement.finish,
              primary: true,
              priority: 100,
            }] : canEdit || archived ? [{
              // An archived project shows Edit switched off; a reader who may only look is not offered it.
              disabled: archived,
              id: 'dashboard-edit',
              label: t('dashboardDetail.edit'),
              onSelect: arrangement.begin,
              priority: 100,
            }] : []),
          ]}
          subtitleContent={dashboard.description || editing ? (
            <div className="flex min-w-0 items-center gap-3">
              {dashboard.description ? (
                <p className="truncate text-xs" style={{ color: 'var(--tx3)' }}>
                  {dashboard.description}
                </p>
              ) : null}
              {editing ? (
                <SaveStatus
                  className="shrink-0"
                  error={arrangement.conflict ? common('autosave.conflict') : null}
                  onRetry={arrangement.conflict ? undefined : arrangement.retry}
                  state={arrangement.conflict ? 'failed' : arrangement.state}
                />
              ) : null}
            </div>
          ) : null}
          rename={canEdit ? {
            label: dashboardText('rename.label'),
            maxLength: 120,
            onRename: (title) => renameDashboard.mutate(
              { title, revision: dashboard.revision },
              {
                onError: (error) => pushToast({
                  body: '',
                  title: formErrorMessage(error, dashboardText('rename.failed')),
                }),
              },
            ),
          } : undefined}
          title={dashboard.title}
        />

        <div
          className="min-h-0 flex-1 overflow-auto p-4"
          ref={changes.containerRef}
          data-testid="dashboard-scroll"
          style={
            editing
              ? {
                backgroundImage: 'radial-gradient(var(--overlay-weak) 1px, transparent 1px)',
                backgroundSize: '24px 24px',
              }
              : undefined
          }
        >
          {dashboard.widgets.length === 0 ? (
            <div className="admin-card p-8 text-center" data-testid="dashboard-empty">
              <p className="text-sm font-medium text-[color:var(--tx)]">{t('dashboardDetail.noWidgets')}</p>
              <p className="mt-1 text-xs text-[color:var(--tx3)]">
                {t('dashboardDetail.emptyBody')}
              </p>
              <button
                className="admin-button admin-button-primary mt-4 mr-2"
                disabled={archived}
                onClick={() => navigate(`${dashboardPath}/designer`)} type="button"
              >
                {dashboardText('designer.title')}
              </button>
              {canEdit || archived ? <button
                className="admin-button admin-button-secondary mt-4"
                disabled={archived}
                onClick={() => {
                  arrangement.begin()
                  setShowAddWidget(true)
                }}
                type="button"
              >
                {t('dashboardDetail.addWidgetYourself')}
              </button> : null}
            </div>
          ) : (
            <DashboardCanvas
              dashboard={dashboard}
              changedWidgetIds={changes.changedWidgetIds}
              editable={editing}
              layout={layout}
              onLayoutChange={arrangement.change}
              onLayoutCommit={arrangement.commit}
              widgetKinds={widgetKinds}
            />
          )}
        </div>
      </div>

      <NestedStage
        active={showAddWidget}
        id="dashboard:add-widget"
        label={t('dashboardDetail.back')}
        onBack={() => setShowAddWidget(false)}
        priority={LOCAL_BACK_PRIORITY.dashboardPanel}
        title={t('dashboardDetail.addWidget')}
      >
        {showAddWidget ? (
          <AddWidgetPanel
            dashboardId={dashboard.id}
            onAdded={() => queryClient.invalidateQueries({ queryKey: dashboardKeys.detail(dashboard.id) })}
            onClose={() => setShowAddWidget(false)}
            onOpenDesigner={!archived ? () => {
              setShowAddWidget(false)
              void navigate(`${dashboardPath}/designer`)
            } : undefined}
          />
        ) : null}
      </NestedStage>

      <NestedStage
        active={showVersions}
        id="dashboard:versions"
        label={t('dashboardDetail.back')}
        onBack={() => setShowVersions(false)}
        priority={LOCAL_BACK_PRIORITY.dashboardVersions}
        title={t('dashboardDetail.versions')}
      >
        {showVersions ? (
          <DashboardVersionsPanel
            dashboardId={dashboard.id}
            onClose={() => setShowVersions(false)}
          />
        ) : null}
      </NestedStage>
      </WorkspaceDrawer>
      <ConfirmDialog
        open={deleteOpen} destructive pending={deletion.isPending}
        title={dashboardText('delete.title', { title: dashboard.title })}
        confirmLabel={dashboardText('delete.action')} cancelLabel={dashboardText('delete.cancel')}
        body={<>
          <p>{dashboardText('delete.body')}</p>
          {deletion.isError ? <p className="mt-2 text-[var(--danger-text)]" role="alert">{dashboardText('delete.failed')}</p> : null}
        </>}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => deletion.mutate(dashboard.id, { onSuccess: () => {
          navigate(`/projects/${projectId}/dashboards`, { replace: true })
        } })}
      />
    </div>
  )
}

export default ProjectDashboardPage
