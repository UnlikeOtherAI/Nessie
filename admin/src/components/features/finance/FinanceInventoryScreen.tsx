import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  firstPageParams, pagedListParamNames, trailBackwardParams, trailForwardParams,
} from '../../../facades/pagination/cursor-trail'
import { PageBody, PageFooter } from '../../shared/PageBody'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { FinanceListFooter } from './FinanceListLayout'

export function parseFinancePage(value: string | null): number {
  const page = Number(value ?? '1')
  return Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1
}

export function FinanceInventoryScreen({
  bodyClassName,
  children,
  dataAttr,
  footer,
  header,
  isPrivate = true,
}: {
  bodyClassName?: string
  children: ReactNode
  dataAttr?: Record<string, string | boolean | undefined>
  footer?: ReactNode
  header: ReactNode
  isPrivate?: boolean
}) {
  return <div
    className="flex h-full min-h-0 min-w-0 flex-col"
    data-nessie-private={isPrivate ? '' : undefined}
    {...dataAttr}
  >
    {header}
    <PageBody className={bodyClassName}>{children}</PageBody>
    {footer}
  </div>
}

export function FinancePagedFooter({
  hideWhenSingle = false,
  inListLayout = false,
  onPageChange,
  page,
  pageSize,
  total,
}: {
  hideWhenSingle?: boolean
  inListLayout?: boolean
  onPageChange: (nextPage: number) => void
  page: number
  pageSize: number
  total: number
}) {
  const count = Math.ceil(total / pageSize)
  if (hideWhenSingle && count <= 1 && page <= 1) return null
  const pager = <PaginationFooter
    page={page - 1}
    pageSize={pageSize}
    pageCount={Math.max(1, count)}
    label=""
    showPageSize={false}
    canNext={page < count}
    canPrevious={page > 1}
    onPageSizeChange={() => undefined}
    onPageChange={next => onPageChange(next + 1)}
  />
  return inListLayout ? <FinanceListFooter>{pager}</FinanceListFooter> : <PageFooter>{pager}</PageFooter>
}

const defaultCursorValid = (value: string) => value.length <= 4096 && /^[A-Za-z0-9_-]+$/.test(value)
const defaultNames = pagedListParamNames('')

export function useFinanceCursorTrail() {
  const [params, setParams] = useSearchParams()
  const cursor = params.get('cursor') ?? undefined
  const page = Number(params.get('page') ?? '0')
  const trail = params.getAll('trail')
  const valid = Number.isSafeInteger(page) && page >= 0 && page <= 10_000
    && (page === 0
      ? !cursor && trail.length === 0
      : Boolean(cursor && defaultCursorValid(cursor))
        && trail.length === page - 1 && trail.every(defaultCursorValid))

  const reset = () => setParams(current => firstPageParams(current, defaultNames))
  const step = (next: number, nextCursor: string | null | undefined, canUse: () => boolean) => {
    if (!canUse() || Math.abs(next - page) !== 1) return
    if (next > page && nextCursor) {
      setParams(current => trailForwardParams(current, defaultNames, { cursor: nextCursor, page: next }))
    } else if (next < page) {
      setParams(current => trailBackwardParams(current, defaultNames, page))
    }
  }

  return { cursor, names: defaultNames, page, params, reset, setParams, step, trail, valid }
}
