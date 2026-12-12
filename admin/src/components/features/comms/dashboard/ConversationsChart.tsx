import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { WidgetTooltip } from '../../dashboards/widget-chart-chrome'

// The dashboards feature's conventions: SVG fills are tokens, so a theme
// switch repaints the chart, and values reach the tooltip only as text.
const axisStyle = { fill: 'var(--tx3)', fontSize: 11 } as const
export const OPENED_FILL = 'var(--accent)'
export const CLOSED_FILL = 'var(--comms-trend-closed)'

export type ConversationsTrendRow = {
  closed: number
  label: string
  opened: number
}

export const ConversationsChart = ({ closed, opened, rows }: {
  closed: string
  opened: string
  rows: ConversationsTrendRow[]
}) => (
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
)
