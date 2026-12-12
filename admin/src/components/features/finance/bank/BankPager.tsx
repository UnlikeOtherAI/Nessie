import { FINANCE_CASH_PAGE_SIZE } from '@nessie/schemas/finance-cash'
import { PaginationFooter } from '../../../shared/PaginationFooter'
export { parseFinancePage as bankPageNumber } from '../FinanceInventoryScreen'

export function BankPager({ page, total, onChange }: {
  page: number; total: number; onChange: (next: number) => void
}) {
  const count = Math.ceil(total / FINANCE_CASH_PAGE_SIZE)
  return <PaginationFooter page={page - 1} pageSize={FINANCE_CASH_PAGE_SIZE} pageCount={count}
    label="" showPageSize={false} canNext={page < count} canPrevious={page > 1}
    onPageSizeChange={() => undefined} onPageChange={next => onChange(next + 1)} />
}
