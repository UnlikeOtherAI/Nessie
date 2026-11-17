import { useTranslation } from 'react-i18next'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import type { TableGridSlotProps } from '../page/slot-props'
import { GridSummary } from './GridSummary'
import { TableRowList } from './phone/TableRowList'
import { TableGrid } from './TableGrid'
import { useGridRows } from './useGridRows'

/**
 * What shows under the bar: a summary's groups while one is set; on a phone
 * the list of rows, unless the person asked to see it as a table; otherwise
 * the grid. docs/plans/2026-11-17-team-databases/interface.md → "3. A table", "Phones"
 */
export const TableGridSlot = (props: TableGridSlotProps) => {
  const { i18n, t } = useTranslation('tablesGrid')
  const phone = useNavigationLayout() === 'single'
  const data = useGridRows(props.detail, props.state)
  const locale = i18n.resolvedLanguage ?? i18n.language
  const yesNo = { yes: t('grid.yes'), no: t('grid.no') }
  if (props.state.parts.summary) {
    return <GridSummary detail={props.detail} locale={locale} state={props.state} yesNo={yesNo} />
  }
  if (phone && !props.showAsTable) return <TableRowList {...props} data={data} locale={locale} yesNo={yesNo} />
  return <TableGrid {...props} data={data} locale={locale} yesNo={yesNo} />
}
