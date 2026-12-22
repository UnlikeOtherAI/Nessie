import { useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { PAGE_SIZE_OPTIONS } from '@nessie/schemas'
import type { PaginationFooterProps } from '../../../components/shared/PaginationFooter'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'

/** Mounted in place of the route's web view. Publish only a committed render. */
export function AdminContent({ publish, ...screen }: AdminPublisher & AdminScreen) {
  useLayoutEffect(() => { publish(screen) })
  return null
}

export function useAdminList() {
  const { t } = useTranslation('common')
  const state = (query: { isPending: boolean; isError: boolean; refetch: () => unknown },
    message = t('forms.actionFailed'), prefix = ''): AdminItem[] | null => {
    if (query.isPending) return [{ id: prefix + 'loading', kind: 'loading', label: t('loading') }]
    if (!query.isError) return null
    return [
      { id: prefix + 'error', kind: 'notice', tone: 'danger', label: message },
      { id: prefix + 'retry', kind: 'button', label: t('retry'), run: () => { void query.refetch() } },
    ]
  }
  const footer = (list: PaginationFooterProps, always = false): AdminItem[] => {
    const { page, pageCount, pageSize, canPrevious, canNext, onPageChange, onPageSizeChange } = list
    if (!always && !canPrevious && !canNext && page === 0 && pageCount <= 1 && pageSize <= 25) return []
    const items: AdminItem[] = [
      { id: 'range', kind: 'row', label: list.label },
      { id: 'pager', kind: 'pager', page: page + 1, pageCount,
        next: canNext ? () => onPageChange(page + 1) : undefined,
        previous: canPrevious ? () => onPageChange(page - 1) : undefined },
    ]
    if (list.showPageSize !== false) items.push({
      id: 'size', kind: 'select', label: t('pagination.itemsPerPage'), selected: String(pageSize),
      choices: [...new Set([pageSize, ...PAGE_SIZE_OPTIONS])].sort((a, b) => a - b)
        .filter(size => !list.maxPageSize || size <= list.maxPageSize)
        .map(size => ({ id: String(size), label: String(size), run: () => onPageSizeChange(size) })),
    })
    return items
  }
  return { state, footer }
}
