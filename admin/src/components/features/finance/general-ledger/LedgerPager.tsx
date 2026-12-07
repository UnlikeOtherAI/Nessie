import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { pagedListParamNames, trailBackwardParams, trailForwardParams } from '../../../../facades/pagination/cursor-trail'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FinanceListFooter } from '../FinanceListLayout'

export function LedgerPager({ name, next, pin, canUse }: {
  name: 'before' | 'after'; next: string | null; pin?: string; canUse: () => boolean
}) {
  const { t } = useTranslation('financeNativeDocuments')
  const [params, setParams] = useSearchParams()
  const names = { ...pagedListParamNames(''), cursor: name }
  const page = params.has(name) ? params.getAll(names.trail).length + 1 : 0
  if (!next && !page) return null
  return <FinanceListFooter><PaginationFooter page={page} pageCount={page + (next ? 2 : 1)}
    label="" positionLabel={t('page', { page: page + 1 })} canPrevious={page > 0} canNext={Boolean(next)}
    pageSize={name === 'before' ? 50 : 40} showPageSize={false} onPageSizeChange={() => undefined}
    onPageChange={target => {
      if (!canUse()) return
      const updated = target > page && next
        ? trailForwardParams(params, names, { cursor: next, page: target }) : trailBackwardParams(params, names, page)
      if (pin) updated.set('throughSequence', pin)
      setParams(updated, { replace: true })
    }} /></FinanceListFooter>
}
