import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import type { TableGridSlotProps } from '../page/slot-props'
import { TableAgentLine } from '../query/live/TableAgentLine'
import { useTableLiveChanges } from '../query/live/useTableLiveChanges'
import { GridSummary } from './GridSummary'
import { TableRowList } from './phone/TableRowList'
import { TableGrid } from './TableGrid'
import { useGridRows } from './useGridRows'

/**
 * What shows under the bar: the line naming an agent at work, then a
 * summary's groups while one is set; on a phone the list of rows, unless the
 * person asked to see it as a table; otherwise the grid. Add row while a
 * summary shows goes back to the rows first, then adds the row.
 * docs/plans/2026-11-17-team-databases/interface.md → "3. A table", "Phones", "Live changes"
 */
export const TableGridSlot = (props: TableGridSlotProps) => {
  const { i18n, t } = useTranslation('tablesGrid')
  const phone = useNavigationLayout() === 'single'
  const data = useGridRows(props.detail, props.state)
  const live = useTableLiveChanges(props.detail.table.id)
  const locale = i18n.resolvedLanguage ?? i18n.language
  const yesNo = { yes: t('grid.yes'), no: t('grid.no') }
  const summary = props.state.parts.summary
  const { setSummary } = props.state
  // The last Add row press the rows answered. A press while a summary shows
  // closes the summary; the grid that comes back answers the press.
  const handled = useRef(props.addRowRequest)
  useEffect(() => {
    if (summary && props.addRowRequest !== handled.current) setSummary(null)
  }, [props.addRowRequest, setSummary, summary])
  useEffect(() => {
    if (!summary) handled.current = props.addRowRequest
  })

  const body = summary
    ? <GridSummary detail={props.detail} locale={locale} state={props.state} yesNo={yesNo} />
    : phone && !props.showAsTable
      ? <TableRowList {...props} addRowHandled={handled.current} data={data} live={live} locale={locale}
        yesNo={yesNo} />
      : <TableGrid {...props} addRowHandled={handled.current} data={data} live={live} locale={locale}
        yesNo={yesNo} />
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <TableAgentLine name={live.agentName} onOpenHistory={props.onOpenHistory} />
      {body}
    </div>
  )
}
