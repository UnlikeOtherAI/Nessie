/**
 * `/projects/:projectId/dashboards/:dashboardId` — one dashboard, full screen.
 *
 * Reached from the project's own Dashboards list and from the live tile on its
 * Overview, so its Back returns to whichever of the two the reader actually
 * came from (`parent: 'origin'` in the surface registry), and falls back to
 * the project's Dashboards list on a cold deep link.
 *
 * View is the default and is chrome-free. Edit adds the grid affordances and
 * saves the layout explicitly, which also appends a version — so every
 * rearrangement is recoverable and attributable. Deliberately NOT a debounced
 * server auto-save: each save appends a `DashboardVersion`, and one row per
 * drag would bury the history the versions panel exists for. The arrangement
 * is still never lost — it is buffered as a local draft under
 * `draft:dashboard-layout:<id>` — and Done carries `If-Match`, so a save that
 * lost a race is refused and the choice is offered in place
 * (docs/navigation/overview.md → "Drafts").
 */


import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import type { DashboardLayout, DashboardWidgetKind } from '@nessie/schemas'
import { Skeleton } from '../../components/primitives/Skeleton'
import { DashboardCanvas } from '../../components/features/dashboards/DashboardCanvas'
import { DashboardVersionsPanel } from '../../components/features/dashboards/DashboardVersionsPanel'
import { AddWidgetPanel } from '../../components/features/dashboards/AddWidgetPanel'
import { useDashboard, useDeleteDashboard, useSaveLayout } from '../../facades/dashboards/hooks'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { LOCAL_BACK_PRIORITY } from '../../navigation/LocalBackContext'
import { dashboardKeys } from '../../facades/dashboards/keys'
import { draftKey, useDraft } from '../../navigation/useDraft'
import { NestedStage } from '../../navigation/NestedStage'
import { runExpandTransition, type ExpandRect } from '../../navigation/motion'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useReducedMotion } from '../../navigation/reduced-motion'
import { usePhoneNavigation } from '../../layouts/admin-shell/PhoneNavigationProvider'
import { WorkspaceDrawer } from '../../components/shared/WorkspaceDrawer'
import { DashboardConversation } from '../../components/features/dashboards/DashboardConversation'
import { useDashboardRealtime } from '../../components/features/dashboards/DashboardRealtimeProvider'
import { useDashboardChanges } from '../../components/features/dashboards/useDashboardChanges'
import {
  reviveDashboardLayoutDraft, type DashboardLayoutDraft,
} from '../../components/features/dashboards/dashboard-layout-draft'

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
  const { projectId, dashboardId } = useParams<{ projectId: string; dashboardId: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const navigation = usePhoneNavigation()
  const dashboardPath = `/projects/${projectId}/dashboards/${dashboardId}`
  const designerOpen = location.pathname.startsWith(`${dashboardPath}/designer`)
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
  const shouldExpand = navigationLayout === 'split' && expandFrom !== null
  useLayoutEffect(() => {
    if (!shouldExpand || !expandFrom) return undefined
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
      if (alive) navigate(`${location.pathname}${location.search}`, { replace: true })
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
  const saveLayout = useSaveLayout(dashboardId ?? '')
  const deletion = useDeleteDashboard()
  const [deleteOpen, setDeleteOpen] = useState(false)
  const queryClient = useQueryClient()

  const [editing, setEditing] = useState(false)
  const [followChanges, setFollowChanges] = useState(true)
  const changes = useDashboardChanges(dashboardQuery.data, followChanges && !editing)
  const [showVersions, setShowVersions] = useState(false)
  const [showAddWidget, setShowAddWidget] = useState(false)
  const [conflictRevision, setConflictRevision] = useState<number | null>(null)

  const layoutDraft = useDraft<DashboardLayoutDraft | null>(
    draftKey('dashboard-layout', dashboardId),
    {
      initial: null,
      revive: reviveDashboardLayoutDraft,
      // An arrangement identical to the server's is not a draft, so opening a
      // dashboard and leaving stores nothing.
      isEmpty: (value) =>
        value === null
        || JSON.stringify(value.layout) === JSON.stringify(dashboard?.layout ?? null),
    },
  )
  const draftLayout = layoutDraft.draft?.layout
  const setDraft = layoutDraft.setDraft
  const currentRevision = dashboard?.revision ?? 0
  const setDraftLayout = useCallback((next: DashboardLayout) => {
    setDraft((current) => ({ layout: next, revision: current?.revision ?? currentRevision }))
  }, [currentRevision, setDraft])

  const widgetKinds = useMemo(() => {
    const map = new Map<string, DashboardWidgetKind>()
    for (const widget of dashboard?.widgets ?? []) {
      map.set(widget.id, widget.kind as DashboardWidgetKind)
    }
    return map
  }, [dashboard])

  const layout = (editing ? draftLayout : dashboard?.layout) ?? { lg: [], md: [], sm: [] }

  // Never a blocking dialog: a refused save renders the choice as a bar over the
  // grid, and the arrangement stays in the draft either way.
  const saveArrangement = (revision?: number) => {
    saveLayout.mutate(
      { layout, ...(revision === undefined ? {} : { revision }) },
      {
        onError: (error) => {
          const details = error instanceof ApiClientError
            ? (error.details as { currentRevision?: number } | undefined)
            : undefined
          setConflictRevision(
            typeof details?.currentRevision === 'number' ? details.currentRevision : null,
          )
        },
        onSuccess: () => {
          layoutDraft.clear()
          setConflictRevision(null)
          setEditing(false)
        },
      },
    )
  }

  const takeTheirs = () => {
    layoutDraft.clear()
    setConflictRevision(null)
    setEditing(false)
    void queryClient.invalidateQueries({ queryKey: dashboardKeys.detail(dashboardId ?? '') })
  }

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
            editing
              ? {
                disabled: saveLayout.isPending,
                id: 'dashboard-done',
                label: saveLayout.isPending ? t('dashboardDetail.saving') : t('dashboardDetail.done'),
                onSelect: () => saveArrangement(layoutDraft.draft?.revision ?? dashboard.revision),
                primary: true,
                priority: 100,
              }
              : {
                id: 'dashboard-edit',
                label: t('dashboardDetail.edit'),
                onSelect: () => {
                  setDraftLayout(draftLayout ?? dashboard.layout)
                  setConflictRevision(null)
                  setEditing(true)
                },
                priority: 100,
              },
          ]}
          subtitleContent={dashboard.description ? (
            <p className="truncate text-xs" style={{ color: 'var(--tx3)' }}>
              {dashboard.description}
            </p>
          ) : null}
          title={dashboard.title}
        />

        {conflictRevision !== null || saveLayout.isError ? (
          <div
            className="flex flex-wrap items-center gap-3 border-b px-6 py-2 text-xs"
            role="status"
            style={{ borderColor: 'var(--sep)', background: 'var(--overlay-weak)' }}
          >
            <span style={{ color: 'var(--tx2)' }}>
              {t('dashboardDetail.conflict')}
            </span>
            <button
              className="rounded px-2.5 py-1 font-medium"
              onClick={() => saveArrangement()}
              style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
              type="button"
            >
              {t('dashboardDetail.keepMine')}
            </button>
            <button
              className="rounded px-2.5 py-1"
              onClick={takeTheirs}
              style={{ background: 'var(--overlay-weak)', color: 'var(--tx2)' }}
              type="button"
            >
              {t('dashboardDetail.takeTheirs')}
            </button>
          </div>
        ) : null}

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
                onClick={() => navigate(`${dashboardPath}/designer`)} type="button"
              >
                {dashboardText('designer.title')}
              </button>
              <button
                className="admin-button admin-button-secondary mt-4"
                onClick={() => {
                  setDraftLayout(draftLayout ?? dashboard.layout)
                  setEditing(true)
                  setShowAddWidget(true)
                }}
                type="button"
              >
                {t('dashboardDetail.addWidgetYourself')}
              </button>
            </div>
          ) : (
            <DashboardCanvas
              dashboard={dashboard}
              changedWidgetIds={changes.changedWidgetIds}
              editable={editing}
              layout={layout}
              onLayoutChange={setDraftLayout}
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
        <AddWidgetPanel
          dashboardId={dashboard.id}
          onAdded={() => queryClient.invalidateQueries({ queryKey: dashboardKeys.detail(dashboard.id) })}
          onClose={() => setShowAddWidget(false)}
        />
      </NestedStage>

      <NestedStage
        active={showVersions}
        id="dashboard:versions"
        label={t('dashboardDetail.back')}
        onBack={() => setShowVersions(false)}
        priority={LOCAL_BACK_PRIORITY.dashboardVersions}
        title={t('dashboardDetail.versions')}
      >
        <DashboardVersionsPanel
          dashboardId={dashboard.id}
          onClose={() => setShowVersions(false)}
        />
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
          layoutDraft.clear()
          navigate(`/projects/${projectId}/dashboards`, { replace: true })
        } })}
      />
    </div>
  )
}

export default ProjectDashboardPage
