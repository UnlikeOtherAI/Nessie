/** The normal-size dashboard shares the conversation's URL-driven side panel. */

import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { DashboardWidgetKind } from '@nessie/schemas'
import { useSidePanelGeometry } from '../../../hooks/useSidePanelGeometry'
import { usePhoneLayout } from '../../../navigation/mobile-shell'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { useDashboard, useDashboardSourceNotes, useRenameDashboard } from '../../../facades/dashboards/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useToasts } from '../../../providers/ToastProvider'
import { SaveStatus } from '../../shared/SaveStatus'
import { SidePanelShell } from '../../shared/SidePanelShell'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { DashboardCanvas } from './DashboardCanvas'
import { useDashboardRealtime } from '../../../providers/DashboardRealtimeProvider'
import { useDashboardLayoutAutosave } from './useDashboardLayoutAutosave'

const PANEL_WIDTH_KEY = 'nessie.dashboardWorkspacePanelWidth'

export const DashboardWorkspacePanel = ({
  dashboardId,
  onClose,
}: {
  dashboardId: string
  onClose: () => void
}) => {
  const { t } = useTranslation('dashboards')
  const { t: common } = useTranslation('common')
  const geometry = useSidePanelGeometry(PANEL_WIDTH_KEY)
  const phoneLayout = usePhoneLayout()
  const dashboard = useDashboard(dashboardId)
  const sourceNotes = useDashboardSourceNotes(dashboardId)
  const realtime = useDashboardRealtime(dashboardId)
  const arrangement = useDashboardLayoutAutosave(dashboard.data)
  const renameDashboard = useRenameDashboard(dashboardId)
  const { pushToast } = useToasts()
  const canEdit = dashboard.data?.viewerCanEdit === true
  const editing = arrangement.editing && canEdit
  const widgetKinds = useMemo(
    () => new Map(
      (dashboard.data?.widgets ?? []).map((widget) => [widget.id, widget.kind as DashboardWidgetKind]),
    ),
    [dashboard.data?.widgets],
  )
  const dashboardData = dashboard.data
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
        role="panel" title={dashboardData?.title ?? t('dashboard')}
        rename={dashboardData && canEdit ? {
          label: t('rename.label'),
          maxLength: 120,
          onRename: (title) => renameDashboard.mutate(
            { title, revision: dashboardData.revision },
            {
              onError: (error) => pushToast({
                body: '',
                title: formErrorMessage(error, t('rename.failed')),
              }),
            },
          ),
        } : undefined}
        subtitle={dashboard.data ? t('revision', { revision: dashboard.data.revision, status: realtime }) : undefined}
        subtitleContent={editing ? (
          <SaveStatus
            error={arrangement.conflict ? common('autosave.conflict') : null}
            onRetry={arrangement.conflict ? undefined : arrangement.retry}
            state={arrangement.conflict ? 'failed' : arrangement.state}
          />
        ) : undefined}
        flowOwnsBack onBack={onClose} backLabel={t('backToChannel')}
        actions={[
          ...(canEdit ? [{
            id: 'dashboard-edit-layout', primary: true, priority: 100,
            selected: editing, label: editing ? t('done') : t('editLayout'),
            onSelect: editing ? arrangement.finish : arrangement.begin,
          }] : []),
          ...(!phoneLayout ? [{ id: 'dashboard-close', label: t('closeWorkspace'), priority: 10, onSelect: onClose }] : []),
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {dashboard.isError ? (
          <div className="rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3 text-sm text-[color:var(--tx3)]">
            {t('dashboardUnavailable')}
          </div>
        ) : dashboard.data ? (
          <DashboardCanvas
            dashboard={dashboard.data}
            editable={editing}
            layout={arrangement.layout ?? dashboard.data.layout}
            onLayoutChange={arrangement.change}
            onLayoutCommit={arrangement.commit}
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
