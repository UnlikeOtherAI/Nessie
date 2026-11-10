import type { UseQueryResult } from '@tanstack/react-query'
import type { CommsOverviewTrend, CommsOverviewTrendDays } from '@nessie/schemas'
import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { HoverHint } from '../../../primitives/HoverHint'
import { QueryState } from '../../../shared/QueryState'
import { WidgetTooltip } from '../../dashboards/widget-chart-chrome'
import { DashboardCard } from './DashboardCard'
import { DASHBOARD_RANGES, formatDelta, formatTrendDay, trendDelta } from './dashboard-format'

// The dashboards feature's conventions: SVG fills are tokens, so a theme
// switch repaints the chart, and values reach the tooltip only as text.
const axisStyle = { fill: 'var(--tx3)', fontSize: 11 } as const
const OPENED_FILL = 'var(--accent)'
const CLOSED_FILL = 'var(--comms-trend-closed)'

const Stat = ({ current, help, label, previous }: {
  current: number
  help: string
  label: string
  previous: number
}) => {
  const { t, i18n } = useTranslation('comms')
  const delta = trendDelta(current, previous)
  const tone = delta === null || delta === 0
    ? 'bg-[color:var(--overlay)] text-[color:var(--tx3)]'
    : delta > 0
      ? 'bg-[color:var(--success-soft)] text-[color:var(--success-text)]'
      : 'bg-[color:var(--danger-soft)] text-[color:var(--danger-text)]'
  return (
    <div className="min-w-[140px]">
      <div className="flex items-center gap-1 text-[13px] font-medium text-[color:var(--tx2)]">
        {label}
        <HoverHint className="text-[color:var(--tx3)]" description={help} label={label}>
          <Info aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.8} />
        </HoverHint>
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-[28px] font-semibold leading-none tabular-nums text-[color:var(--tx)]">
          {new Intl.NumberFormat(i18n.language).format(current)}
        </span>
        <span
          className={`rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums ${tone}`}
          title={t('dashboard.conversations.deltaTitle')}
        >
          {delta === null ? '—' : formatDelta(delta, i18n.language)}
        </span>
      </div>
    </div>
  )
}

const LegendMark = ({ fill, label }: { fill: string; label: string }) => (
  <span className="flex items-center gap-1.5">
    {/* A square swatch: the :root radius tokens would round a `rounded-sm` this small into a dot. */}
    <span aria-hidden="true" className="inline-block h-2.5 w-2.5" style={{ background: fill, borderRadius: 2 }} />
    {label}
  </span>
)

export const ConversationsCard = ({ onRange, range, trend }: {
  onRange: (days: CommsOverviewTrendDays) => void
  range: CommsOverviewTrendDays
  trend: UseQueryResult<CommsOverviewTrend>
}) => {
  const { t, i18n } = useTranslation('comms')
  const opened = t('dashboard.conversations.opened')
  const closed = t('dashboard.conversations.closed')
  const rows = (trend.data?.days ?? []).map((day) => ({
    label: formatTrendDay(day.date, i18n.language), opened: day.opened, closed: day.closed,
  }))
  return (
    <DashboardCard
      controls={(
        <select
          aria-label={t('dashboard.conversations.rangeLabel')}
          className="admin-input admin-input-compact"
          onChange={(event) => onRange(DASHBOARD_RANGES.find((days) => String(days) === event.target.value) ?? 14)}
          value={range}
        >
          {DASHBOARD_RANGES.map((days) => (
            <option key={days} value={days}>{t('dashboard.conversations.range', { count: days })}</option>
          ))}
        </select>
      )}
      labelId="comms-dashboard-conversations"
      title={t('dashboard.conversations.title')}
    >
      <QueryState
        errorLabel={t('dashboard.conversations.error')}
        loadingLabel={t('dashboard.conversations.loading')}
        query={trend}
      >
        {() => trend.data ? (
          <>
            <div className="mt-3 flex flex-wrap gap-8">
              <Stat
                current={trend.data.totals.opened}
                help={t('dashboard.conversations.openedHelp')}
                label={opened}
                previous={trend.data.previous.opened}
              />
              <Stat
                current={trend.data.totals.closed}
                help={t('dashboard.conversations.closedHelp')}
                label={closed}
                previous={trend.data.previous.closed}
              />
            </div>
            <div className="comms-trend-chart mt-5">
              <div className="mb-2 flex gap-4 text-xs text-[color:var(--tx3)]">
                <LegendMark fill={OPENED_FILL} label={opened} />
                <LegendMark fill={CLOSED_FILL} label={closed} />
              </div>
              <div aria-label={t('dashboard.conversations.chartLabel')} className="h-[240px]" role="img">
                <ResponsiveContainer height="100%" width="100%">
                  <BarChart barGap={2} data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke="var(--sep)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" interval="preserveStartEnd" stroke="var(--sep)" tick={axisStyle} tickLine={false} />
                    <YAxis allowDecimals={false} stroke="var(--sep)" tick={axisStyle} tickLine={false} width={32} />
                    <Tooltip content={<WidgetTooltip />} cursor={{ fill: 'var(--overlay-weak)' }} />
                    <Bar dataKey="opened" fill={OPENED_FILL} isAnimationActive={false} name={opened} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="closed" fill={CLOSED_FILL} isAnimationActive={false} name={closed} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </>
        ) : null}
      </QueryState>
    </DashboardCard>
  )
}
