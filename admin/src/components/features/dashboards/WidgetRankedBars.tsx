/**
 * One series ranked across categories, as a list.
 *
 * A horizontal bar chart of one measure is a list with lengths: the label and
 * the value are text a person reads, so they are text — full width, real
 * type, never an axis tick cut off at ninety-six pixels — and the bar under
 * them only carries the comparison. No chart library is involved.
 */

import type { NumberFormat } from '@nessie/schemas'
import type { CategoryChartRow } from './dashboard-chart-data'
import { formatNumber } from './widget-format'

export const RankedBars = ({
  categoryKey,
  color,
  format,
  rows,
  valueKey,
}: {
  categoryKey: string
  color: string
  format?: NumberFormat
  rows: CategoryChartRow[]
  valueKey: string
}) => {
  const largest = rows.reduce((max, row) => Math.max(max, Number(row[valueKey] ?? 0)), 0)

  return (
    <ul className="dashboard-ranked" data-dashboard-plot data-testid="ranked-bars">
      {rows.map((row) => {
        const label = String(row[categoryKey] ?? '—')
        const value = Number(row[valueKey] ?? 0)
        const share = largest > 0 ? Math.max(0, Math.min(value / largest, 1)) : 0
        return (
          <li className="dashboard-ranked-row" key={label}>
            <span className="truncate text-xs text-[color:var(--tx2)]" title={label}>{label}</span>
            <span className="text-xs font-medium tabular-nums text-[color:var(--tx)]">{formatNumber(value, format)}</span>
            <span aria-hidden className="dashboard-ranked-track">
              <span className="dashboard-ranked-fill" style={{ width: `${share * 100}%`, background: color }} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}
