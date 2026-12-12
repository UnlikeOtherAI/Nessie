import './dashboard-widgets.css'
import { ChannelPresentation, useChannelPresentation } from '../../primitives/ChannelPanelHost'
/**
 * The read/edit dashboard surface without page chrome.
 *
 * The full dashboard page and the scaled conversation preview share this
 * canvas. A preview is therefore a literal smaller rendering of the same grid
 * and widget cards, not a dashboard-shaped second implementation.
 */

import {
  faCircleCheck, faCircleExclamation, faCircleInfo, faLightbulb, faTriangleExclamation, type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import type { DashboardLayout, DashboardTone, DashboardWidgetKind } from '@nessie/schemas'

import {
  useWidgetData,
  useRefreshWidgetData,
  type DashboardDetailRecord,
  type DashboardWidgetRecord,
} from '../../../facades/dashboards/hooks'
import { OVERLAY_LAYER } from '../../../navigation/overlay'
import { Pill } from '../../primitives/Pill'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { DashboardGrid } from './DashboardGrid'
import { DashboardWidgetCard } from './DashboardWidgetCard'
import { useIsProjectArchived } from '../../../facades/projects/hooks'

const DashboardWidgetSlot = ({
  compact = false,
  editable,
  frozen,
  widget,
}: {
  compact?: boolean
  editable: boolean
  frozen: boolean
  widget: DashboardWidgetRecord
}) => {
  const { t } = useTranslation('dashboards')
  const { data: projection, refetch } = useWidgetData(widget.id, { compact })
  const refreshWidget = useRefreshWidgetData()
  const retry = () => {
    if (compact) {
      void refetch()
      return
    }
    refreshWidget.mutate(widget.id)
  }

  return (
    <div className="relative h-full">
      {editable ? (
        <div
          className="dashboard-widget-handle absolute inset-x-0 top-0 h-6 cursor-move"
          style={{ zIndex: OVERLAY_LAYER.stack }}
          title={t('dragToMove')}
        />
      ) : null}
      {projection ? (
        <DashboardWidgetCard
          {...(!compact && !frozen ? { onRetry: retry } : {})}
          projection={projection}
          surface={compact ? 'message' : 'dashboard'}
        />
      ) : (
        <SkeletonBlock className="h-full rounded-[var(--radius-lg)]" />
      )}
    </div>
  )
}

/**
 * An insight is a callout in its tone: the same soft fill, border and ink a
 * notice wears anywhere else, with a mark so the tone is never colour alone.
 */
const INSIGHT_TONE: Record<DashboardTone, { icon: IconDefinition; box: string; mark: string }> = {
  neutral: { icon: faLightbulb, box: 'border-[color:var(--sep)] bg-[color:var(--panel)]', mark: 'text-[color:var(--tx3)]' },
  accent: { icon: faLightbulb, box: 'border-[color:var(--sep)] bg-[color:var(--panel-soft)]', mark: 'text-[color:var(--thinking)]' },
  info: { icon: faCircleInfo, box: 'border-[color:var(--info-border)] bg-[color:var(--info-soft)]', mark: 'text-[color:var(--info-text)]' },
  success: { icon: faCircleCheck, box: 'border-[color:var(--success-border)] bg-[color:var(--success-soft)]', mark: 'text-[color:var(--success-text)]' },
  warning: { icon: faTriangleExclamation, box: 'border-[color:var(--warning-border)] bg-[color:var(--warning-soft)]', mark: 'text-[color:var(--warning-text)]' },
  danger: { icon: faCircleExclamation, box: 'border-[color:var(--danger-border)] bg-[color:var(--danger-soft)]', mark: 'text-[color:var(--danger-text)]' },
}

/**
 * An agent can add a widget before it has arranged the dashboard. The canvas
 * appends those widgets in the same deterministic grid slot everywhere it is
 * rendered, so an unseen widget is impossible in both the full page and chat.
 */
export const completeDashboardLayout = (
  base: DashboardLayout,
  widgets: DashboardWidgetRecord[],
  widgetKinds: Map<string, DashboardWidgetKind>,
): DashboardLayout => {
  const ensure = (rects: DashboardLayout['lg'], columns: number, width: number) => {
    const placed = new Set(rects.map((rect) => rect.widgetId))
    const missing = widgets.filter((widget) => !placed.has(widget.id))
    let y = rects.reduce((max, rect) => Math.max(max, rect.y + rect.h), 0)
    return [
      ...rects.filter((rect) => widgetKinds.has(rect.widgetId)),
      ...missing.map((widget, index) => {
        const rect = {
          widgetId: widget.id,
          x: (index * width) % columns,
          y,
          w: Math.min(width, columns),
          h: 6,
        }
        if ((index + 1) * width >= columns) y += 6
        return rect
      }),
    ]
  }
  return {
    lg: ensure(base.lg, 12, 6),
    md: ensure(base.md, 8, 4),
    sm: ensure(base.sm, 4, 4),
  }
}

export const DashboardCanvas = ({
  changedWidgetIds,
  compact = false,
  dashboard,
  editable = false,
  layout,
  onLayoutChange,
  onLayoutCommit,
  widgetKinds,
}: {
  changedWidgetIds?: ReadonlySet<string>
  /** Conversation cards load bounded projections; the workspace stays full fidelity. */
  compact?: boolean
  dashboard: DashboardDetailRecord
  editable?: boolean
  layout: DashboardLayout
  onLayoutChange?: (layout: DashboardLayout) => void
  /** The end of a person's drag or resize — what edit mode saves. */
  onLayoutCommit?: (layout: DashboardLayout) => void
  widgetKinds: Map<string, DashboardWidgetKind>
}) => {
  const { t } = useTranslation('dashboards')
  const frozen = useIsProjectArchived(dashboard.projectId)
  const inChannel = useChannelPresentation()
  const completeLayout = completeDashboardLayout(layout, dashboard.widgets, widgetKinds)
  const insights = dashboard.presentation.insights
  const executive = dashboard.presentation.style === 'executive'

  return (
    <div className="flex flex-col gap-3">
      {insights.length > 0 ? (
        <section
          aria-label={t('insights')}
          className={insights.length > 1 ? 'grid gap-3 md:grid-cols-2' : 'grid gap-3'}
          data-testid="dashboard-insights"
        >
          {insights.map((insight) => {
            const tone = INSIGHT_TONE[insight.tone]
            return (
              <p
                className={[
                  'flex items-start gap-2.5 rounded-[var(--radius-md)] border text-[color:var(--tx)]',
                  executive ? 'px-4 py-3 text-[15px] leading-6' : 'px-3.5 py-2.5 text-sm leading-5',
                  tone.box,
                ].join(' ')}
                data-tone={insight.tone}
                key={insight.id}
              >
                <FontAwesomeIcon
                  aria-hidden
                  className={['h-3.5 w-3.5 shrink-0', executive ? 'mt-[5px]' : 'mt-[3px]', tone.mark].join(' ')}
                  icon={tone.icon}
                />
                <span className="min-w-0">{insight.text}</span>
              </p>
            )
          })}
        </section>
      ) : null}
      {dashboard.presentation.filters.length > 0 ? (
        <div
          aria-label={t('filtered', { filters: dashboard.presentation.filters.map((filter) => filter.label).join(', ') })}
          className="flex flex-wrap items-center gap-1.5"
          data-testid="dashboard-active-filters"
        >
          {dashboard.presentation.filters.map((filter) => (
            <Pill key={filter.id} size="sm" tone="outline" uppercase={false}>{filter.label}</Pill>
          ))}
        </div>
      ) : null}
      <ChannelPresentation.Provider value={editable ? null : inChannel}>
      <DashboardGrid
        editable={editable && !frozen}
        layout={completeLayout}
        onLayoutChange={onLayoutChange}
        onLayoutCommit={onLayoutCommit}
        widgetKinds={widgetKinds}
      >
        {dashboard.widgets.map((widget) => (
          <div key={widget.id} data-dashboard-widget-id={widget.id}
            className={changedWidgetIds?.has(widget.id) ? 'rounded-[var(--radius-lg)] outline outline-2 outline-[color:var(--accent)]' : undefined}>
            <DashboardWidgetSlot compact={compact} editable={editable && !frozen} frozen={frozen} widget={widget} />
          </div>
        ))}
      </DashboardGrid>
      </ChannelPresentation.Provider>
    </div>
  )
}
