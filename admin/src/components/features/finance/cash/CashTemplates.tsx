import { BankFeedback } from '../bank/BankFeedback'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { Notice } from '../../../primitives/Notice'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FINANCE_CASH_PAGE_SIZE } from '@nessie/schemas/finance-cash'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { cashAreaLabel, cashEditorPath, cashPagePath, cashRecordPath, cashWorkspaceModel } from '../../../../facades/finance-cash/presentation'
import { cashTemplateDetail } from '../../../../facades/finance-cash/template-presentation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Input } from '../../../shared/FormControls'
import { FinanceDataTable } from '../FinanceDataTable'
import { CashFacts } from './CashFacts'
import { Icon } from '../../../primitives/icons'


export function CashTemplates({ recordId }: { recordId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const location = useLocation()
  const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const requestedPage = Number(params.get('page') ?? 1)
  const page = Number.isSafeInteger(requestedPage) && requestedPage >= 1 && requestedPage <= 1000000 ? requestedPage : 1
  const search = recordId ? '' : (params.get('search') ?? '').slice(0, 160)
  const valid = !recordId || z.string().uuid().safeParse(recordId).success
  const query = useCashPage('templates', page, search, recordId ? { templateId: recordId.toLowerCase() } : {}, valid)
  const data = query.data
  const row = recordId ? data?.rows[0] : undefined
  const detail = row && cashTemplateDetail(row, Boolean(data?.write), i18n.language, t)
  const model = data && !recordId ? cashWorkspaceModel(data, i18n.language, t) : null
  const title = row?.title ?? cashAreaLabel('templates', t)
  const allowed = () => query.canUse() && data?.write === true
  const options = detail?.actions ?? model?.actions ?? []
  const pageCount = Math.ceil((data?.total ?? 0) / FINANCE_CASH_PAGE_SIZE)
  const update = (criteria: { search?: string; page?: string }) => setParams(current => {
    const next = new URLSearchParams(current)
    for (const key of ['search', 'page'] as const) {
      if (criteria[key]) next.set(key, criteria[key])
      else next.delete(key)
    }
    return next
  }, { replace: true })
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private data-finance-live="cash-templates">
    <FinanceFilterHeader count={Number(Boolean(search))} onClear={() => update({})}
      filters={!recordId ? <Input type="search" aria-label={t('cash.search')} placeholder={t('cash.search')}
        maxLength={160} value={search}
        onChange={event => update(event.target.value ? { search: event.target.value } : {})} /> : null}
      title={title} leading={<Icon name="credits" size="lg" />}
      wrapTitle onBack={() => {
        void open(recordId ? cashPagePath('templates') : cashPagePath('transactions'))
      }}
      actions={options.map((option, index) => ({
        id: option.id, label: option.label, priority: 100 - index, primary: index === 0,
        onSelect: () => {
          if (allowed()) void open(cashEditorPath(recordId ? cashRecordPath('templates', recordId) : cashPagePath('templates'),
            option.id, location.search))
        },
      }))} />
    <PageBody>
      {location.state?.cashSaved && <Notice role="status" tone="success">{t('cash.saved')}</Notice>}
      {!valid ? <p role="alert">{t('cash.recordMissing')}</p> : !data || query.isError ? <BankFeedback error={query.error} retry={query.refetch} />
          : detail ? <><CashFacts model={detail.facts} />{detail.status ? <p role="status">{detail.status}</p> : null}</>
              : model ? <FinanceDataTable model={{ ...model.table, emptyLabel: t(search ? 'cash.empty' : 'cash.template.empty') }}
                  onOpen={id => { if (query.canUse()) void open(cashRecordPath('templates', id)) }} /> : null}
    </PageBody>
    {!recordId && pageCount > 1 ? <PageFooter><PaginationFooter page={page - 1}
      pageSize={FINANCE_CASH_PAGE_SIZE} pageCount={pageCount} label="" showPageSize={false}
      canNext={page < pageCount} canPrevious={page > 1} onPageSizeChange={() => undefined}
      onPageChange={n => update({ search, page: String(n + 1) })} /></PageFooter> : null}
  </div>
}
