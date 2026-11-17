import type { TableDetailResponse, TableView } from '@nessie/schemas'
import { useTabParam } from '../../../../navigation/useTabParam'
import { ALL_ROWS_TAB } from '../page/TableViewsStrip'

/**
 * The saved view the page has open, read from the address the way the views
 * strip keeps it (`?view=`); null on All rows. The grid keeps its widths and
 * totals with that view's layout.
 */
export const useOpenView = (detail: TableDetailResponse): TableView | null => {
  const [tab] = useTabParam('view', [ALL_ROWS_TAB, ...detail.views.map((view) => view.id)], ALL_ROWS_TAB)
  return detail.views.find((view) => view.id === tab) ?? null
}
