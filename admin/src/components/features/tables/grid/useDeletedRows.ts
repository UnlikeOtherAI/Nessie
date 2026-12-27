import { useTranslation } from 'react-i18next'
import type { TableDetailResponse } from '@nessie/schemas'
import { useToasts } from '../../../../providers/ToastProvider'
import { tableRefusalMessage, useWriteTableRows } from '../api'
import { formatCount } from '../present'
import { rowWriteProblem } from '../refusals'
import { restoreRequests } from './row-selection'

/** The phone, grid and History all restore by ID, with one outcome per row. */
export const useDeletedRows = (detail: TableDetailResponse) => {
  const { t } = useTranslation('tablesGrid')
  const { pushToast } = useToasts()
  const write = useWriteTableRows(detail.table.id)

  // Undo can run after leaving the row screen. Await the result here, since
  // per-call mutation callbacks are detached when their component unmounts.
  const restoreRows = async (ids: readonly string[]): Promise<boolean> => {
    let restored = 0
    let problem: string | null = null
    try {
      for (const request of restoreRequests(detail.table.key, ids)) {
        const result = await write.mutateAsync(request)
        restored += result.accepted
        problem ??= rowWriteProblem(result, request.ids.length)
      }
    } catch (error) {
      problem = tableRefusalMessage(error)
    }
    if (!problem) return true
    pushToast(restored > 0 ? {
      title: t('bulk.partialRestore', { restored: formatCount(restored), requested: formatCount(ids.length) }),
      body: problem,
    } : { title: problem, body: '' })
    return false
  }

  const announceDeleted = (ids: readonly string[], problem: string | null = null) => {
    pushToast({
      title: t('bulk.deleted', { count: ids.length, formatted: formatCount(ids.length) }),
      body: problem ?? '', actionLabel: t('bulk.undo'), onOpen: () => void restoreRows(ids),
    })
  }
  return { write, restoreRows, announceDeleted }
}
