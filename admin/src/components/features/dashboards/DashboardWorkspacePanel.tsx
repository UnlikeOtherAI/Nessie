/** The normal-size dashboard shares the conversation's URL-driven side panel. */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { DashboardWidgetKind } from '@nessie/schemas'
import { useSidePanelGeometry } from '../../../hooks/useSidePanelGeometry'
import { usePhoneLayout } from '../../../navigation/mobile-shell'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { useDashboard, useDashboardSourceNotes, useSaveLayout } from '../../../facades/dashboards/hooks'
import { SidePanelShell } from '../channels/side-panel/SidePanelShell'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { DashboardCanvas } from './DashboardCanvas'
import { useDashboardRealtime } from './DashboardRealtimeProvider'

const PANEL_WIDTH_KEY = 'nessie.dashboardWorkspacePanelWidth'

export const DashboardWorkspacePanel = ({
  dashboardId,
  onClose,
}: {
  dashboardId: string
  onClose: () => void
}) => {
  const { t } = useTranslation('dashboards')
  const geometry = useSidePanelGeometry(PANEL_WIDTH_KEY)
  const phoneLayout = usePhoneLayout()
  const dashboard = useDashboard(dashboardId)
  const sourceNotes = useDashboardSourceNotes(dashboardId)
  const realtime = useDashboardRealtime(dashboardId)
  const saveLayout = useSaveLayout(dashboardId)
  const [editing, setEditing] = useState(false)
  const [draftLayout, setDraftLayout] = useState<import('@nessie/schemas').DashboardLayout | null>(null)
  const baseRevision = useRef<number | null>(null)
  useEffect(() => {
    if (!editing && dashboard.data) setDraftLayout(dashboard.data.layout)
  }, [dashboard.data, editing])
  const widgetKinds = useMemo(
    () => new Map(
      (dashboard.data?.widgets ?? []).map((widget) => [widget.id, widget.kind as DashboardWidgetKind]),
    ),
    [dashboard.data?.widgets],
  )
  const saveError = saveLayout.error
  const isRevisionConflict = saveError instanceof ApiClientError
    && saveError.code === 'DASHBOARD_REVISION_CONFLICT'
  const reloadAuthoritativeLayout = () => {
    if (!dashboard.data) return
    baseRevision.current = dashboard.data.revision
    setDraftLayout(dashboard.data.layout)
    saveLayout.reset()
  }
  const retryDraftAgainstCurrentRevision = () => {
    if (!dashboard.data || !draftLayout) return
    saveLayout.reset()
    baseRevision.current = dashboard.data.revision
    saveLayout.mutate(
      { layout: draftLayout, revision: dashboard.data.revision },
      {
        onError: () => void dashboard.refetch(),
        onSuccess: () => setEditing(false),
      },
    )
  }

  const saveEditedLayout = (): void => {
    if (!dashboard.data) return
    saveLayout.mutate(
      {
        layout: draftLayout ?? dashboard.data.layout,
        revision: baseRevision.current ?? dashboard.data.revision,
      },
      {
        // Refetch before offering a retry: no stale revision is ever silently
        // replayed over an agent or another editor.
        onError: () => void dashboard.refetch(),
        onSuccess: () => setEditing(false),
      },
    )
  }

  const beginEditingLayout = (): void => {
    if (!dashboard.data) return
    baseRevision.current = dashboard.data.revision
    setDraftLayout(dashboard.data.layout)
    setEditing(true)
  }


  return (
    <SidePanelShell
      ariaLabel={t('workspace')}
      isClosing={false}
      onClose={onClose}
      panelWidth={geometry.panelWidth}
      persistPanelWidth={geometry.persistPanelWidth}
      resizePanel={geometry.resizePanel}
      resizePanelWithKeyboard={geometry.resizePanelWithKeyboard}
      viewportWidth={geometry.viewportWidth}
    >
      <ScreenHeader
        role="panel" title={dashboard.data?.title ?? t('dashboard')}
        subtitle={dashboard.data ? t('revision', { revision: dashboard.data.revision, status: realtime }) : t('loadingDashboard')}
        flowOwnsBack onBack={onClose} backLabel={t('backToChannel')}
        actions={[
          ...(dashboard.data ? [{
            id: 'dashboard-edit-layout', disabled: editing && saveLayout.isPending, primary: true, priority: 100,
            selected: editing, label: editing ? (saveLayout.isPending ? t('saving') : t('done')) : t('editLayout'),
            onSelect: editing ? saveEditedLayout : beginEditingLayout,
          }] : []),
          ...(!phoneLayout ? [{ id: 'dashboard-close', label: t('closeWorkspace'), priority: 10, onSelect: onClose }] : []),
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {saveError ? (
          <section
            aria-live="assertive"
            className="mb-3 rounded-md border border-[color:var(--warning-border)] bg-[color:var(--warning-soft)] p-3 text-sm text-[color:var(--warning-text)]"
          >
            <p>
              {isRevisionConflict
                ? t('conflict')
                : t('saveError')}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                className="admin-button admin-button-secondary text-xs"
                onClick={() => {
                  reloadAuthoritativeLayout()
                  setEditing(false)
                }}
                type="button"
              >
                {t('reloadLayout')}
              </button>
              <button
                className="admin-button admin-button-primary text-xs"
                disabled={!dashboard.data || !draftLayout || saveLayout.isPending}
                onClick={retryDraftAgainstCurrentRevision}
                type="button"
              >
                {t('keepRetry')}
              </button>
            </div>
          </section>
        ) : null}
        {dashboard.isError ? (
          <div className="rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3 text-sm text-[color:var(--tx3)]">
            {t('dashboardUnavailable')}
          </div>
        ) : dashboard.data ? (
          <DashboardCanvas
            dashboard={dashboard.data}
            editable={editing}
            layout={draftLayout ?? dashboard.data.layout}
            onLayoutChange={setDraftLayout}
            widgetKinds={widgetKinds}
          />
        ) : (
          <SkeletonBlock className="h-64 w-full rounded-lg" />
        )}
        {sourceNotes.data && sourceNotes.data.length > 0 ? (
          <section aria-label={t('sourceNotes')} className="mt-5 border-t border-[color:var(--sep)] pt-3">
            <h3 className="text-xs font-semibold text-[color:var(--tx)]">{t('sourceNotes')}</h3>
            <ul className="mt-2 space-y-1 text-xs text-[color:var(--tx3)]">
              {sourceNotes.data.map((source) => {
                const attribution = dashboard.data?.presentation.attributions.find(
                  (entry) => entry.sourceId === source.id,
                )
                if (attribution?.visible === false) return null
                return (
                  <li key={source.id}>
                    <span className="text-[color:var(--tx2)]">{attribution?.label ?? source.name}</span>
                    {' · '}{source.kind === 'static' ? t('staticImport') : t('httpsSource')}
                    {source.sourceReference ? ` · ${source.sourceReference}` : ''}
                    {source.canonicalUrl ? ` · ${source.canonicalUrl}` : ''}
                    {source.contentDigest ? ` · ${t('digest')} ${source.contentDigest.slice(0, 12)}` : ''}
                  </li>
                )
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </SidePanelShell>
  )
}
